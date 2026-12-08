import mongoose from 'mongoose';

export function createMongoConnectionManager({mongooseInstance=mongoose,getUri=()=>{
  if(process.env.MONGODB_URI)return process.env.MONGODB_URI;
  if(process.env.NODE_ENV==='production')throw new Error('MONGODB_URI is required in production.');
  return 'mongodb://127.0.0.1:27017/solver';
},options={}}={}){
  const connectionOptions={serverSelectionTimeoutMS:8000,connectTimeoutMS:8000,socketTimeoutMS:12000,waitQueueTimeoutMS:5000,...options,autoIndex:false};
  let pendingConnection;
  return function connectToDatabase(){
    if(mongooseInstance.connection.readyState===1)return Promise.resolve(mongooseInstance.connection);
    if(pendingConnection)return pendingConnection;
    pendingConnection=Promise.resolve().then(async()=>{
      const uri=getUri();
      if(!uri)throw new Error('MongoDB connection configuration is missing.');
      await mongooseInstance.connect(uri,connectionOptions);
      return mongooseInstance.connection;
    }).finally(()=>{pendingConnection=null;});
    return pendingConnection;
  };
}

export const connectToDatabase=createMongoConnectionManager();
