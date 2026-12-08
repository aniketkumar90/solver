import 'dotenv/config';
import mongoose from 'mongoose';
import {connectToDatabase} from '../database.js';
import {inspectWebsiteIndexData,applyWebsiteIndexes} from './website-index-migration.js';

const apply=process.argv.includes('--apply');
function safeFailureCategory(error){const pending=[error,error?.cause,error?.reason];while(pending.length){const item=pending.shift();if(!item)continue;if(['ENOTFOUND','EAI_AGAIN','ETIMEOUT','ESERVFAIL'].includes(item.code))return item.code==='ENOTFOUND'?'DATABASE_HOST_NOT_FOUND':item.code==='EAI_AGAIN'?'DATABASE_DNS_TEMPORARY_FAILURE':'DATABASE_DNS_OR_NETWORK_TIMEOUT';if(item.name==='MongooseServerSelectionError')return'DATABASE_UNREACHABLE';if(item.servers instanceof Map)for(const server of item.servers.values())pending.push(server.error);}return'INDEX_MIGRATION_CHECK_FAILED';}
async function main(){
  try{
    await connectToDatabase();
    const inspection=await inspectWebsiteIndexData(mongoose.connection.db);
    const production=process.env.NODE_ENV==='production'||process.env.VERCEL_ENV==='production';
    const migration=apply?await applyWebsiteIndexes(mongoose.connection.db,{inspection,approved:process.env.ALLOW_WEBSITE_INDEX_CREATION==='true',productionConfirmed:!production||(process.env.CONFIRM_PRODUCTION_DATABASE_IDENTITY==='SOLVER_PRODUCTION_DATABASE_VERIFIED'&&process.env.CONFIRM_PRODUCTION_INDEX_MIGRATION==='SOLVER_WEBSITE_INDEXES_V1')}):{status:inspection.safe?'check_passed':'blocked',changesApplied:false,reason:inspection.safe?null:'DUPLICATES_OR_INVALID_URLS'};
    console.log(JSON.stringify({status:migration.status,readOnly:!migration.changesApplied,automaticIndexCreationDisabled:true,databaseName:mongoose.connection.name,...inspection,...migration}));
    if(!inspection.safe)process.exitCode=2;else if(apply&&migration.status==='blocked')process.exitCode=3;
  }catch(error){console.log(JSON.stringify({status:'failed',category:safeFailureCategory(error),automaticIndexCreationDisabled:true,changesApplied:false}));process.exitCode=1;}
  finally{await mongoose.disconnect().catch(()=>{});}
}
await main();
