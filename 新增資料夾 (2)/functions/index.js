import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getDatabase} from 'firebase-admin/database';
import {defineString} from 'firebase-functions/params';
import {onRequest} from 'firebase-functions/v2/https';
import {answerKey, teacherNotes} from './content.js';

const origin = defineString('QUIZ_ORIGIN');
const databaseURL = defineString('QUIZ_DATABASE_URL');
const teacherEmail = defineString('QUIZ_TEACHER_EMAIL');
const duration = 480_000;
const day = 86_400_000;
const validClass = value => /^[1-9][0-9]{2}$/.test(value);
const bonus = rank => rank<=5?3:rank<=10?2:1;
const formatResult = ({score,rank}) => ({score,rank,bonus:bonus(rank)});
const deadline = room => room.startsAt ? room.startsAt+duration : null;
const fail = (status,message) => Object.assign(new Error(message),{status});

function firebase() {
  return app ??= initializeApp({databaseURL:databaseURL.value()});
}
let app;

async function authenticate(request) {
  const token = request.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw fail(401,'請先登入教師介面');
  let claims;
  try { claims = await getAuth(firebase()).verifyIdToken(token); }
  catch { throw fail(401,'登入已失效，請重新登入'); }
  if (claims.email?.toLowerCase() !== teacherEmail.value().trim().toLowerCase()) {
    throw fail(403,'此帳號未開放教師權限');
  }
}

export function createHandler({classRef, authorize, clock = Date.now, uuid = randomUUID}) {
  return async function handle(path,data,request) {
    const now=clock();
    if(path.startsWith('/teacher/')) await authorize(request);
    if(path==='/teacher/intro') return teacherNotes;
    if(path==='/teacher/room' || path==='/teacher/begin' || path==='/teacher/results' || path==='/start'){
      const {className,seat}=data;
      if(!validClass(className))throw fail(400,'請輸入三位數班級');
      const ref=classRef(className);
      if(path!=='/teacher/room'&&path!=='/teacher/results')await ref.get();
      if(path==='/teacher/room'){
        const raceId=uuid();
        const {snapshot}=await ref.transaction(room=>{
          if(room && now-room.createdAt<day && (!room.startsAt||now<deadline(room)))return;
          return {id:raceId,createdAt:now};
        },undefined,false);
        const room=snapshot.val();
        return {className,started:!!room.startsAt};
      }
      if(path==='/teacher/begin'){
        const {committed,snapshot}=await ref.transaction(room=>{
          if(!room||now-room.createdAt>=day||room.startsAt)return;
          return {...room,startsAt:now};
        },undefined,false);
        if(!committed)throw fail(409,snapshot.val()?.startsAt?'本場已開始':'這個班級尚未建立場次或場次已過期');
        return {deadline:now+duration};
      }
      if(path==='/teacher/results'){
        const room=(await ref.get()).val();
        if(!room)throw fail(404,'找不到班級場次');
        const results=Object.entries(room.attempts||{}).map(([key,a])=>a.result
          ? {seat:Number(key),...formatResult(a.result)}
          : {seat:Number(key),score:null,rank:null,bonus:0});
        results.sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.seat-b.seat);
        return {className,deadline:deadline(room),results};
      }
      if(!Number.isInteger(seat)||seat<1||seat>40)throw fail(400,'座號請輸入 1–40');
      const secret=uuid();
      const {committed,snapshot}=await ref.transaction(room=>{
        if(!room||now-room.createdAt>=day||room.attempts?.[seat]||(room.startsAt&&now>=deadline(room)))return;
        return {...room,attempts:{...room.attempts,[seat]:{secret}}};
      },undefined,false);
      const room=snapshot.val();
      if(!committed){
        if(!room||now-room.createdAt>=day)throw fail(404,'請等老師建立班級場次');
        if(room.startsAt&&now>=deadline(room))throw fail(410,'本場作答時間已結束');
        throw fail(409,'這個座號已加入本場，請使用原本的裝置繼續');
      }
      return {token:[className,seat,room.id,secret].join('.'),deadline:deadline(room),now};
    }
    if(path!=='/state'&&path!=='/finish')throw fail(404,'找不到操作');
    const match=typeof data.token==='string'&&data.token.match(/^([1-9][0-9]{2})\.([1-9]|[1-3][0-9]|40)\.([a-f0-9-]{36})\.([a-f0-9-]{36})$/);
    if(!match)throw fail(401,'請先加入班級');
    const [,className,seat,raceId,secret]=match;
    const ref=classRef(className);
    const owns = room => room?.id===raceId && room.attempts?.[seat]?.secret===secret;
    if(path==='/state'){
      const room=(await ref.get()).val();
      if(!owns(room))throw fail(404,'找不到本次作答');
      if(now-room.createdAt>=day)throw fail(410,'本場已過期');
      return {deadline:deadline(room),now};
    }
    await ref.get();
    const answers=data.answers;
    if(!Array.isArray(answers)||answers.length!==answerKey.length||answers.some((a,i)=>!Array.isArray(a)||a.length!==answerKey[i].length||a.some(v=>typeof v!=='string'||v.length>24))){
      throw fail(400,'完成全部 12 題才能交卷');
    }
    const score=answerKey.reduce((sum,key,i)=>sum+(key.every((value,j)=>value===answers[i][j])?2:0),0);
    const {snapshot}=await ref.transaction(room=>{
      if(!owns(room)||!room.startsAt||now>=deadline(room)||room.attempts[seat].result)return;
      const rank=(room.completed??0)+1;
      return {...room,completed:rank,attempts:{...room.attempts,[seat]:{secret,result:{rank,score}}}};
    },undefined,false);
    const room=snapshot.val();
    if(!owns(room))throw fail(404,'找不到本次作答');
    const result=room.attempts[seat].result;
    if(result)return formatResult(result);
    if(!room.startsAt)throw fail(409,'老師還沒開始計時');
    throw fail(410,'時間到，這次未列入完賽排名');
  };
}

const handler=createHandler({
  classRef:className=>getDatabase(firebase()).ref('careerQuiz/classes/'+className),
  authorize:authenticate
});

export const quiz=onRequest({region:'asia-east1',maxInstances:5},async(request,response)=>{
  if(request.get('Origin')!==origin.value()){
    response.status(403).json({error:'請從正式遊戲網址開啟'});return;
  }
  response.set({
    'Access-Control-Allow-Origin':origin.value(),
    'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':'Content-Type, Authorization',
    'Cache-Control':'no-store',
    'Vary':'Origin'
  });
  if(request.method==='OPTIONS'){response.status(204).end();return;}
  if(request.method!=='POST'){response.status(405).json({error:'不支援的操作'});return;}
  try {
    const data=request.body;
    if(!data || typeof data!=='object' || Array.isArray(data))throw fail(400,'資料格式錯誤');
    response.json(await handler(request.path,data,request));
  } catch(err) {
    if(!err.status)console.error(err);
    response.status(err.status||500).json({error:err.status?err.message:'暫時無法處理，請稍後重試'});
  }
});
