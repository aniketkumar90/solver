import {randomUUID} from 'node:crypto';

export const SETUP_LEASE_MS=45_000;
export const SETUP_EXECUTION_DEADLINE_MS=25_000;
export const SETUP_CHECK_TIMEOUT_MS=8_000;
export const SETUP_DISCOVERY_BATCH_SIZE=5;
export const SETUP_MAX_RETRIES=5;

export function publicSetupTask(task){
  if(!task)return null;
  const now=Date.now(),leaseUntil=task.leaseUntil?new Date(task.leaseUntil).getTime():0,nextAttemptAt=task.nextAttemptAt?new Date(task.nextAttemptAt).getTime():0;
  const retryAvailable=(task.retryCount||0)<SETUP_MAX_RETRIES;
  const canContinue=retryAvailable&&(
    task.status==='pending'&&(!nextAttemptAt||nextAttemptAt<=now)||
    task.status==='processing'&&(!leaseUntil||leaseUntil<=now)
  );
  return {taskId:task.taskId,websiteId:task.websiteId,status:task.status,phase:task.phase,
    progress:task.progress||{},retryCount:task.retryCount||0,nextAttemptAt:task.nextAttemptAt||null,
    failureCategory:task.failureCategory||null,startedAt:task.startedAt||null,completedAt:task.completedAt||null,canContinue};
}

export async function claimSetupTask(Model,{owner,websiteId,taskId,now=new Date(),leaseMs=SETUP_LEASE_MS,leaseId=randomUUID()}={}){
  const filter={...(owner?{owner}:{}),...(websiteId?{websiteId}:{}),...(taskId?{taskId}:{}),retryCount:{$lt:SETUP_MAX_RETRIES},
    $or:[{status:'pending'},{status:'processing',leaseUntil:{$lte:now}},{status:'processing',leaseUntil:{$exists:false}},{status:'processing',leaseUntil:null}],
    $and:[{$or:[{nextAttemptAt:{$exists:false}},{nextAttemptAt:null},{nextAttemptAt:{$lte:now}}]}]};
  const task=await Model.findOneAndUpdate(filter,{$set:{status:'processing',leaseId,leaseUntil:new Date(now.getTime()+leaseMs),startedAt:now},$inc:{runCount:1}},{new:true,sort:{createdAt:1}});
  return task?{task,leaseId}:null;
}

export async function releaseSetupTask(Model,{taskId,leaseId,status='pending',now=new Date(),retry=false,category=null}={}){
  const update={$set:{status,...(category?{failureCategory:category}:{}),...(status==='completed'||status==='partially_completed'||status==='failed'?{completedAt:now}:{})},$unset:{leaseId:1,leaseUntil:1}};
  if(retry)update.$inc={retryCount:1};
  return Model.updateOne({taskId,leaseId,status:'processing'},update);
}

export async function withCheckTimeout(operation,{timeoutMs=SETUP_CHECK_TIMEOUT_MS,signal}={}){
  const controller=new AbortController();
  const abort=()=>controller.abort();
  signal?.addEventListener('abort',abort,{once:true});
  let timer;
  try{
    const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();const error=new Error('Check deadline reached');error.code='CHECK_TIMEOUT';reject(error);},timeoutMs);});
    return await Promise.race([Promise.resolve().then(()=>operation(controller.signal)),timeout]);
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
