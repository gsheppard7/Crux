import { useEffect, useRef, useState } from 'react'
import App from '../App'
import { Modal } from '../components/Modal'
import { createId } from '../model/route'
import { loadClimber } from '../climber/profile'
import {type Board,type Change,type Post,type Profile,emptyBoard,localBoard,shareSchema,snapshot} from './posts'
import {Avatar,PostCard,toggle} from './PostCard'
import {Icon} from './Icon'
import './social.css'

const tabs=['Feed','Climb','Saved','Profile'] as const
type Tab=typeof tabs[number]

function Welcome({profiles,enter,create}:{profiles:Profile[];enter:(id:string)=>void;create:(profile:Profile)=>void}){
 const [name,setName]=useState(()=>{const n=loadClimber().name;return n==='You'?'':n})
 return <div className="welcome safe-x">
 <div className="intro">
 <div className="brand"><Icon name="Climb"/> CRUX</div>
 <div className="entry">
 <h1>{profiles.length?'Welcome back.':<>Every climb.<br/><em>Every move.</em></>}</h1>
 {profiles.map(p=><button className="identity" key={p.id} onClick={()=>enter(p.id)}><Avatar person={p}/>{p.name}<Icon name="arrow"/></button>)}
 <form onSubmit={e=>{e.preventDefault();if(name.trim())create({name:name.trim(),id:createId('user'),bio:''})}}>
 <label>{profiles.length?'Add a local profile':'Your climber name'}<input autoComplete="nickname" placeholder="Display name" required maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label>
 <button className="action" disabled={!name.trim()}>{profiles.length?'Add profile':'Create profile'}<Icon name="arrow"/></button>
 </form>
 <small>Local profiles share this device’s feed and climb library.</small>
 </div></div></div>
}

function Composer({draft,close,publish}:{draft:Post;close:()=>void;publish:(p:Post)=>void}){
 const [post,setPost]=useState(draft)
 return <Modal title="New post" onClose={close}>
 <form className="compose" onSubmit={e=>{e.preventDefault();if(post.title.trim())publish({...post,title:post.title.trim()})}}>
 <img src={post.photo} alt="Climb preview"/>
 {([['title','Climb name',120],['grade','Difficulty',20],['place','Gym or location',100],['caption','Caption',1500],['beta','Intended beta',2000]] as const).map(([key,label,maxLength])=>{
 const props={maxLength,value:post[key],onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>setPost({...post,[key]:e.target.value})}
 return <label key={key}>{label}{maxLength>500?<textarea {...props}/>:<input {...props} required={key==='title'}/>}</label>
 })}
 <p>{post.moves.length?`Includes the selected beta · ${post.moves.length} steps`:'Add beta above or use Find beta before posting.'}</p>
 <small>Only post photos you have permission to share. Visible to profiles on this device.</small>
 <button className="action" disabled={!post.title.trim()}>Post climb</button>
 </form></Modal>
}

export function Crux(){
 const [board,setBoard]=useState<Board>(emptyBoard)
 const [ready,setReady]=useState(false)
 const [user,enter]=useState('')
 const [tab,setTab]=useState<Tab>('Feed')
 const [view,setView]=useState('')
 const [following,setFollowing]=useState(false)
 const [draft,setDraft]=useState<Post|null>(null)
 const [edit,setEdit]=useState<Profile|null>(null)
 const [error,setError]=useState('')
 const start=useRef<{x:number;y:number}|null>(null)
 const file=useRef<HTMLInputElement>(null)
 const me=board.profiles.find(p=>p.id===user)
 useEffect(()=>{localBoard().then(setBoard).catch(()=>setError('Unable to open local storage.')).finally(()=>setReady(true))},[])
 async function write(changes:Change[]){
 try{setBoard(await localBoard(changes));return true}
 catch{setError('Unable to save. Check available storage and try again.');return false}
 }
 function navigate(next:Tab){setView('');setTab(next)}
 async function importPost(f:File){
 try{
 if(f.size>16000000)throw Error()
 const {post}=shareSchema.parse(JSON.parse(await f.text()))
 if(board.posts.some(p=>p.id===post.id)){setError('This climb is already in your feed.');return}
 // A file cannot create a sign-in identity or claim a local profile.
 const imported={...post,author:{...post.author,id:'import:'+post.author.id.replace(/^import:/,'')}}
 if(await write([{table:'posts',value:imported}])){setFollowing(false);navigate('Feed')}
 }catch{setError('Choose a Crux post file under 16 MB.')}
 }
 const message=error && <button className="error" role="alert" onClick={()=>setError('')}>{error} ×</button>
 if(!ready)return <div className="welcome" role="status">Opening Crux…</div>
 if(!me)return <>{message}<Welcome profiles={board.profiles} enter={enter} create={async value=>{if(await write([{table:'profiles',value}]))enter(value.id)}}/></>
 const person=board.profiles.find(p=>p.id===view)??board.posts.find(p=>p.author.id===view)?.author??me
 const mine=person.id===user
 const follows=board.activity.filter(a=>a.kind==='follow')
 const followingIds=new Set(follows.filter(a=>a.user===user).map(a=>a.target))
 const savedIds=new Set(board.activity.filter(a=>a.user===user&&a.kind==='save').map(a=>a.target))
 const posts=board.posts.filter(p=>tab==='Saved'?savedIds.has(p.id):tab==='Profile'?p.author.id===person.id:!following||followingIds.has(p.author.id))
 const visit=(p:Profile)=>{setView(p.id);setTab('Profile')}
 const people=Array.from(new Map([...board.posts.map(p=>p.author),...board.profiles].map(p=>[p.id,p])).values()).filter(p=>p.id!==user)
 return <div className="crux" onTouchStart={e=>{
 const t=e.touches[0]
 start.current=e.touches.length===1 && !(e.target as Element).closest('input,textarea,select,[role=dialog],[role=toolbar],[data-testid=editor-canvas],.people')?{x:t.clientX,y:t.clientY}:null
 }} onTouchCancel={()=>start.current=null} onTouchEnd={e=>{
 const origin=start.current;start.current=null
 if(!origin)return
 const dx=e.changedTouches[0].clientX-origin.x
 const dy=e.changedTouches[0].clientY-origin.y
 const next=tabs[tabs.indexOf(tab)+(dx<0?1:-1)]
 if(next && Math.abs(dx)>65 && Math.abs(dx)>Math.abs(dy)*2)navigate(next)
 }}>
 {message}
 <div className="studio-space" hidden={tab!=='Climb'}>
 <App active={tab==='Climb'&&!draft} onPost={r=>setDraft(snapshot(r,me))}/>
 </div>
 {tab!=='Climb' && <div className="page safe-x" key={tab+person.id}>
 <div className="stream">
 <header className="line"><h1>{tab==='Feed'?'Crux':tab}</h1>
 {tab==='Feed'&&<button className="link push" onClick={()=>file.current?.click()}>Import post</button>}
 <button className="action" aria-label="New climb" onClick={()=>navigate('Climb')}><Icon name="Add"/></button></header>
 <input ref={file} type="file" accept=".json,application/json" hidden onChange={e=>{const f=e.target.files?.[0];if(f)void importPost(f);e.target.value=''}}/>
 {tab==='Feed' && <>
 <div className="filters"><button aria-pressed={!following} onClick={()=>setFollowing(false)}>For you</button><button aria-pressed={following} onClick={()=>setFollowing(true)}>Following</button></div>
 <div className="people">{[me,...people].map(p=><button key={p.id} onClick={()=>visit(p)}><Avatar person={p}/>{p.id===user?'You':p.name}</button>)}</div>
 </>}
 {tab==='Profile' && <section className="profile">
 <div className="banner"/><Avatar person={person}/><h2>{person.name}</h2><p>{person.bio}</p>
 <div className="stats"><span><b>{posts.length}</b> Posts</span><span><b>{follows.filter(a=>a.target===person.id).length}</b> Followers</span><span><b>{follows.filter(a=>a.user===person.id).length}</b> Following</span></div>
 <div className="line">{mine?<><button className="soft" onClick={()=>setEdit(person)}>Edit profile</button><button className="soft" onClick={()=>{navigate('Feed');setFollowing(false);enter('')}}>Switch profile</button></>:<>
 <button className="action" onClick={()=>write([toggle(board,user,'follow',person.id)])}>{followingIds.has(person.id)?'Unfollow':'Follow'}</button><button className="soft" onClick={()=>setView('')}>My profile</button></>}</div>
 </section>}
 {posts.length===0 && <section className="empty">
 <h2>{tab==='Saved'?'Keep a climb for later':following&&tab==='Feed'?'Follow a climber':'Your next project'}</h2>
 <p>{tab==='Saved'?'Tap the bookmark on any post to find it here.':following&&tab==='Feed'?'Open a profile above to follow their climbs.':'Pick a wall photo, check the holds and share your beta.'}</p>
 <button className="action" onClick={()=>navigate(tab==='Saved'?'Feed':'Climb')}>{tab==='Saved'?'Explore feed':'Open climb'} <Icon name="arrow"/></button>
 </section>}
 {posts.map(post=><PostCard key={post.id} {...{post,board,me,visit,write}}/>)}
 <small className="local">On this device · Share a post file to send a climb.</small>
 </div></div>}
 <nav aria-label="Main" className="dock">{tabs.map(t=><button key={t} aria-current={tab===t?'page':undefined} onClick={()=>navigate(t)}><Icon name={t}/>{t}</button>)}</nav>
 {draft && <Composer draft={draft} close={()=>setDraft(null)} publish={async value=>{
 if(await write([{table:'posts',value}])){setDraft(null);setFollowing(false);navigate('Feed')}
 }}/>}
 {edit && <Modal title="Edit profile" onClose={()=>setEdit(null)}><form className="compose" onSubmit={async e=>{e.preventDefault();if(edit.name.trim()&& await write([{table:'profiles',value:{...edit,name:edit.name.trim()}}]))setEdit(null)}}>
 <label>Display name<input maxLength={40} required value={edit.name} onChange={e=>setEdit({...edit,name:e.target.value})}/></label>
 <label>Bio<textarea maxLength={150} value={edit.bio} onChange={e=>setEdit({...edit,bio:e.target.value})}/></label>
 <button className="action">Save profile</button>
 </form></Modal>}
 </div>
}
