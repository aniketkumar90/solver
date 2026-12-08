import {validateUrl} from './safe-http.js';

export function normalizeWebsiteUrl(value){
  const url=validateUrl(String(value));
  url.search='';
  url.hash='';
  return url.href;
}

export function tryNormalizeWebsiteUrl(value){
  try{return normalizeWebsiteUrl(value);}catch{return null;}
}
