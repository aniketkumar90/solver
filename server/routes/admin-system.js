import {Router} from 'express';
import mongoose from 'mongoose';
import {runAtlasDiagnostics} from '../diagnostics/atlas.js';
import {authenticate,allowRoles} from '../middleware/auth.js';

export function createAdminSystemRouter({authenticateMiddleware=authenticate,roleMiddleware=allowRoles('super_admin'),diagnostics=runAtlasDiagnostics}={}){
  const router=Router();
  router.get('/atlas-diagnostics',authenticateMiddleware,roleMiddleware,async(req,res)=>{
    const started=Date.now();
    try{
      const result=await diagnostics({connection:mongoose.connection,uri:process.env.MONGODB_URI,logger:console});
      res.json(result);
    }catch(error){
      console.error('atlas-diagnostics internal failure',JSON.stringify({name:error?.name||'Error',code:typeof error?.code==='string'?error.code:'UNKNOWN'}));
      res.status(500).json({status:'fail',checkedAt:new Date().toISOString(),durationMs:Date.now()-started,failureCategories:['DIAGNOSTIC_INTERNAL_ERROR'],checks:{diagnostic:{status:'fail',durationMs:Date.now()-started,category:'DIAGNOSTIC_INTERNAL_ERROR',message:'The diagnostic could not be completed.'}}});
    }
  });
  return router;
}

export default createAdminSystemRouter();
