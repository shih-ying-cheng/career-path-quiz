const region = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-';
const duration = 480_000;
const day = 86_400_000;
const asError = (status,message) => Object.assign(new Error(message),{status});

export async function createQuizConnection(config, answerKey) {
  if (!config.apiKey || config.apiKey.startsWith('PASTE_') || !config.teacherUid || config.teacherUid.startsWith('PASTE_')) {
    throw asError(503,'請先填寫 firebase-config.js 的 Web API Key 和教師 UID');
  }
  const [appModule,authModule,databaseModule] = await Promise.all([
    import(region+'app.js'),import(region+'auth.js'),import(region+'database.js')
  ]);
  const {initializeApp}=appModule;
  const {getAuth,signInAnonymously,signInWithEmailAndPassword,signOut}=authModule;
  const {getDatabase,ref,get,set,serverTimestamp,onValue}=databaseModule;
  const {teacherUid,...firebaseConfig}=config;
  const app=initializeApp(firebaseConfig);
  const auth=getAuth(app);
  const db=getDatabase(app);
  let offset=0;
  onValue(ref(db,'.info/serverTimeOffset'),snapshot=>{offset=Number(snapshot.val())||0;});
  await auth.authStateReady();
  const now=()=>Date.now()+offset;
  const path=(className,suffix)=>ref(db,'careerSpark/classes/'+className+'/'+suffix);
  const roomRef=className=>path(className,'session');
  const read=async item=>(await get(item)).val();
  const deadline=room=>room.startsAt?room.startsAt+duration:null;
  const validClass=value=>typeof value==='string'&&/^[1-9][0-9]{2}$/.test(value);
  const grade=answers=>answerKey.reduce((sum,key,i)=>sum+(key.length===answers[i]?.length&&key.every((tile,j)=>tile===answers[i][j])?2:0),0);

  async function enterTeacher(email,password) {
    let user;
    try{({user}=await signInWithEmailAndPassword(auth,email,password));}
    catch{throw asError(401,'教師登入失敗，請核對電子郵件、密碼和 Firebase 登入方式');}
    if(user.uid!==teacherUid){
      await signOut(auth);
      throw asError(403,'此帳號未設定為教師');
    }
    try{await read(ref(db,'careerSpark/teacherCheck'));}
    catch{await signOut(auth);throw asError(403,'教師權限未啟用，請核對資料庫規則中的 UID');}
  }
  async function student() {
    if(auth.currentUser?.isAnonymous)return auth.currentUser;
    if(auth.currentUser)await signOut(auth);
    try{return (await signInAnonymously(auth)).user;}
    catch{throw asError(503,'學生無法加入，請老師確認 Firebase 已啟用匿名登入');}
  }
  async function api(action,data) {
    if(action.startsWith('teacher/')&&auth.currentUser?.uid!==teacherUid)throw asError(401,'請先登入教師介面');
    if(['teacher/room','teacher/begin','teacher/results','start'].includes(action)){
      const {className,seat}=data;
      if(!validClass(className))throw asError(400,'請輸入三位數班級');
      if(action==='start')await student();
      const session=roomRef(className);
      const room=await read(session);
      if(action==='teacher/room'){
        if(room && now()-room.createdAt<day && (!room.startsAt||now()<deadline(room)))return {className,started:!!room.startsAt};
        await set(session,{id:crypto.randomUUID(),createdAt:serverTimestamp(),startsAt:0});
        return {className,started:false};
      }
      if(!room)throw asError(404,'請等老師建立班級場次');
      if(action==='teacher/begin'){
        if(room.startsAt)throw asError(409,'這場已開始，開始時間不會重設');
        await set(path(className,'session/startsAt'),serverTimestamp());
        return {deadline:deadline(await read(session))};
      }
      if(action==='teacher/results'){
        const entries=await read(path(className,'entries/'+room.id))||{};
        const rows=Object.entries(entries).filter(([,entry])=>entry?.uid).map(([number,entry])=>({seat:Number(number),...entry}));
        const finished=rows.filter(row=>row.submittedAt>0).sort((a,b)=>a.submittedAt-b.submittedAt||a.seat-b.seat);
        const results=finished.map((row,i)=>{
          let score=0;
          try{score=grade(JSON.parse(row.answers));}catch{}
          return {seat:row.seat,score,rank:i+1,bonus:i<5?3:i<10?2:1};
        });
        results.push(...rows.filter(row=>!row.submittedAt).sort((a,b)=>a.seat-b.seat).map(row=>({seat:row.seat,score:null,rank:null,bonus:0})));
        return {className,deadline:deadline(room),results};
      }
      if(!Number.isInteger(seat)||seat<1||seat>40)throw asError(400,'座號請輸入 1–40');
      if(now()-room.createdAt>=day || (room.startsAt&&now()>=deadline(room)))throw asError(410,'本場已截止，請等老師建立新場次');
      const entry=path(className,'entries/'+room.id+'/'+seat);
      const uid=auth.currentUser.uid;
      try{await set(entry,{uid,submittedAt:0,answers:''});}
      catch{
        let prior;
        try{prior=await read(entry);}catch{}
        if(!prior||prior.uid!==uid||prior.submittedAt)throw asError(409,'這個座號已加入，或場次已截止');
      }
      return {token:[className,room.id,seat].join('.'),deadline:deadline(room),now:now()};
    }
    if(action!=='state'&&action!=='finish')throw asError(404,'找不到操作');
    const match=typeof data.token==='string'&&data.token.match(/^([1-9][0-9]{2})\.([a-f0-9-]{36})\.([1-9]|[1-3][0-9]|40)$/);
    if(!match)throw asError(400,'請先加入班級');
    const [,className,id,seat]=match;
    await student();
    const room=await read(roomRef(className));
    if(room?.id!==id)throw asError(404,'本次場次已結束或更新');
    if(action==='state'){
      if(now()-room.createdAt>=day)throw asError(410,'本場已過期');
      return {deadline:deadline(room),now:now()};
    }
    const entry=path(className,'entries/'+id+'/'+seat);
    const prior=await read(entry);
    if(prior?.submittedAt)return {score:grade(JSON.parse(prior.answers))};
    if(!room.startsAt||now()>=deadline(room))throw asError(410,'作答時間已結束');
    if(!Array.isArray(data.answers)||data.answers.length!==answerKey.length)throw asError(400,'請完成 12 題');
    await set(entry,{uid:auth.currentUser.uid,submittedAt:serverTimestamp(),answers:JSON.stringify(data.answers)});
    return {score:grade(data.answers)};
  }
  return {enterTeacher,api,logout:()=>signOut(auth)};
}
