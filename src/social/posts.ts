import { z } from 'zod'
import { createId } from '../model/route'
import type { Route } from '../model/schema'
import { betasFromSession } from '../model/session'
import { planStamp } from '../planner/stamp'
import { downloadText } from '../lib/imageFile'

export const profileSchema = z.object({id:z.string().min(1).max(100),name:z.string().trim().min(1).max(40),bio:z.string().max(150)})
export type Profile = z.infer<typeof profileSchema>
const postSchema = z.object({
  id:z.string().min(1).max(100), author:profileSchema, created:z.number(),
  title:z.string().trim().min(1).max(120), grade:z.string().max(20), place:z.string().max(100), caption:z.string().max(1500),
  beta:z.string().max(2000), moves:z.array(z.object({title:z.string().max(500),target:z.string().nullable()})).max(500),
  photo:z.string().startsWith('data:image/'),
  holds:z.array(z.object({id:z.string(),label:z.string(),u:z.number().min(0).max(1),v:z.number().min(0).max(1)})).max(2000)
})
export type Post = z.infer<typeof postSchema>
export function snapshot(route:Route,author:Profile):Post {
 const s=route.session
 const plan = s && s.stamp === planStamp(route,s.climber) ? betasFromSession(s)?.[s.betaIndex] : null
 return {
 id:createId('post'),author,created:Date.now(),title:route.name,grade:route.grade,place:'',caption:'',beta:'',
 photo:route.image.dataUrl ?? '',
 holds:route.holds.filter(h=>h.inRoute).map(({id,u,v,label})=>({id,u,v,label})),
 moves:plan?.steps?.map(step=>{
 const contact=step.limb && step.contacts[step.limb]
 return {title:step.title,target:typeof contact==='string'?contact:contact?.kind==='hold'?contact.id:null}
 })??[]
 }
}

export const shareSchema=z.object({format:z.literal('crux-post-1'),post:postSchema})
export async function share(post:Post){
 const json=JSON.stringify(shareSchema.parse({format:'crux-post-1',post}))
 const file=new File([json],'climb.crux-post.json',{type:'application/json'})
 if(navigator.share && navigator.canShare?.({files:[file]})){
 try{await navigator.share({title:post.title,files:[file]});return}
 catch(e){if(e instanceof Error && e.name==='AbortError')return}
 }
 downloadText(file.name,json)
}

export type Activity = {id:string; user:string; kind:'like'|'save'|'follow'|'comment'; target:string; text:string; created:number}
export type Board={profiles:Profile[]; posts:Post[]; activity:Activity[]}
export const emptyBoard:Board={profiles:[],posts:[],activity:[]}
export type Change = { [K in keyof Board]: {table:K;value:Board[K][number];remove?:boolean} }[keyof Board]

// Posts are immutable snapshots. A reaction never rewrites a wall photo.
export function localBoard(changes:Change[]=[]):Promise<Board>{
 return new Promise((resolve,reject)=>{
 const request=indexedDB.open('crux-community',1)
 request.onupgradeneeded=()=>Object.keys(emptyBoard).forEach(k=>request.result.createObjectStore(k,{keyPath:'id'}))
 request.onerror=()=>reject(request.error)
 request.onsuccess=()=>{
 const db=request.result
 const tx=db.transaction(Object.keys(emptyBoard),changes.length?'readwrite':'readonly')
 for(const {table,value,remove} of changes){
 const store=tx.objectStore(table)
 if(remove)store.delete(value.id)
 else store.put(value)
 }
 const profiles=tx.objectStore('profiles').getAll()
 const posts=tx.objectStore('posts').getAll()
 const activity=tx.objectStore('activity').getAll()
 tx.oncomplete=()=>resolve({profiles:profiles.result,posts:posts.result.sort((a,b)=>b.created-a.created),activity:activity.result.sort((a,b)=>a.created-b.created)})
 tx.onabort=()=>reject(tx.error)
 db.close()
 }
 })
}
