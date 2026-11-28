import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const runId=/^v2-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{5}$/;
export const fail=(status,message)=>Object.assign(new Error(message),{status});
export const read=(file)=>{try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch{return null}};

export function openArchive(file,firstProject){
  let document={version:1,projects:[firstProject]};
  if(file&&fs.existsSync(file)){
    const saved=read(file);
    if(saved?.version!==1||!Array.isArray(saved.projects)||!saved.projects.some(p=>p?.id===firstProject.id)||
      saved.projects.some(p=>!p||!Array.isArray(p.chats)||typeof p.name!=='string'||
        p.chats.some(c=>!c||!Array.isArray(c.messages)||!Array.isArray(c.jobs)||!Array.isArray(c.selected)))) {
      throw fail(503,'项目档案无法读取，原文件已保留。');
    }
    document=saved;
  }
  return {
    get projects(){return document.projects},
    change(edit){
      const next=structuredClone(document);
      const result=edit(next.projects);
      if(file){
        const temp=file+'.'+randomUUID()+'.tmp';
        try{
          fs.mkdirSync(path.dirname(file),{recursive:true});
          fs.writeFileSync(temp,JSON.stringify(next)+'\n',{flag:'wx'});
          fs.renameSync(temp,file);
        }catch{
          try{fs.unlinkSync(temp)}catch{}
          throw fail(503,'项目档案暂时无法保存，请检查本地磁盘后再试。');
        }
      }
      document=next;
      return result;
    }
  };
}
