import assert from 'node:assert/strict';
import type { UserView } from '@zm/platform-contracts';

export interface Result {status:number;data:Record<string,unknown>;}
export class Client {
  cookie='';csrf='';
  constructor(readonly base:string){}
  async call(path:string,method='GET',body?:unknown):Promise<Result>{
    const response=await fetch(this.base+path,{method,headers:{...(this.cookie?{cookie:this.cookie}:{}),...(this.csrf?{'x-csrf-token':this.csrf}:{}),...(body!==undefined?{'content-type':Buffer.isBuffer(body)?'application/zip':'application/json'}:{})},body:body===undefined?undefined:Buffer.isBuffer(body)?new Uint8Array(body):JSON.stringify(body),redirect:'manual'});
    for(const cookie of response.headers.getSetCookie())if(cookie.startsWith('zm_session='))this.cookie=cookie.split(';')[0]!;
    const data:unknown=await response.json().catch(()=>({}));return {status:response.status,data:data as Record<string,unknown>};
  }
  async ok<T=Record<string,unknown>>(path:string,method='GET',body?:unknown):Promise<T>{const result=await this.call(path,method,body);assert.equal(result.status,200,`${method} ${path}: ${JSON.stringify(result.data)}`);return result.data as T;}
  async login(subject:'owner'|'alice'|'bob'):Promise<UserView>{await this.ok('/test/login','POST',{subject,provider:'google',ageConfirmed:true});const user=await this.ok<UserView>('/me');this.csrf=user.csrf;return user;}
}
