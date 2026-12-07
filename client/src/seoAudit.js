export const AUDIT_BATCH_CONFLICT='Another audit batch is already processing.';

export async function processAuditBatches({api,websiteId,auditId,onBatch,maxWaitMs=80000,now=()=>Date.now(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
  const startedAt=now();
  let done=false;
  while(!done){
    let response;
    try{
      response=await api.post(`/websites/${encodeURIComponent(websiteId)}/seo-audits/${encodeURIComponent(auditId)}/process`,undefined,{timeout:65000});
    }catch(error){
      if(error.response?.status!==409||error.response?.data?.error!==AUDIT_BATCH_CONFLICT)throw error;
      const remaining=maxWaitMs-(now()-startedAt);
      if(remaining<=0)throw error;
      const retryAfter=Number(error.response.data.retryAfterMs);
      const delay=Number.isFinite(retryAfter)?Math.max(250,Math.min(5000,retryAfter)):1000;
      await sleep(Math.min(delay,remaining));
      continue;
    }
    done=Boolean(response.data.done);
    if(onBatch)await onBatch(response.data);
  }
}
