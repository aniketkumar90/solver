import jwt from 'jsonwebtoken';
import { User } from '../models/index.js';
export async function authenticate(req,res,next){try{const token=req.headers.authorization?.replace(/^Bearer\s+/i,'');if(!token)return res.status(401).json({error:'Authentication required'});const payload=jwt.verify(token,process.env.JWT_SECRET);const user=await User.findById(payload.sub).select('name email role status');if(!user||user.status!=='active')return res.status(401).json({error:'Account unavailable'});req.user=user;next();}catch{return res.status(401).json({error:'Invalid or expired session'});}}
export const allowRoles=(...roles)=>(req,res,next)=>roles.includes(req.user?.role)?next():res.status(403).json({error:'Insufficient permissions'});
