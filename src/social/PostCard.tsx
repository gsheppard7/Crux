import { useState } from 'react'
import { createId } from '../model/route'
import { type Activity,type Board,type Change,type Post,type Profile,share } from './posts'
import {Icon} from './Icon'

export function Avatar({person}:{person:Profile}){
 return <span className="avatar" aria-hidden="true">{person.name.slice(0,1).toUpperCase()}</span>
}

export function toggle(board:Board,user:string,kind:Exclude<Activity['kind'],'comment'>,target:string):Change{
 const existing=board.activity.find(a=>a.user===user&&a.kind===kind&&a.target===target)
 return {table:'activity',remove:!!existing,value:existing??{id:createId(kind),user,kind,target,text:'',created:Date.now()}}
}

export function PostCard({post,me,board,write,visit}:{post:Post;me:Profile;board:Board;write:(changes:Change[])=>Promise<boolean>;visit:(p:Profile)=>void}){
 const [comments,setComments]=useState(false)
 const [show,setShow]=useState(false)
 const [step,setStep]=useState(0)
 const [text,setText]=useState('')
 const author=board.profiles.find(p=>p.id===post.author.id)??post.author
 const actions=board.activity.filter(a=>a.target===post.id)
 const likes=actions.filter(a=>a.kind==='like')
 const replies=actions.filter(a=>a.kind==='comment')
 const liked=likes.some(a=>a.user===me.id)
 const saved=actions.some(a=>a.kind==='save'&&a.user===me.id)
 const move=post.moves[step]
 return <article className="post">
 <div className="line">
 <button className="byline" onClick={()=>visit(author)}><Avatar person={author}/><span>{author.name}<small>{[post.place,new Date(post.created).toLocaleDateString(undefined,{month:'short',day:'numeric'})].filter(Boolean).join(' · ')}</small></span></button>
 {post.grade && <b className="grade">{post.grade}</b>}
 </div>
 <div className="wall">
 <img src={post.photo} loading="lazy" alt={post.title}/>
 {show && post.holds.map(h=><span key={h.id} className={move?.target===h.id?'marker hot':'marker'} style={{left:h.u*100+'%',top:h.v*100+'%'}}>{h.label}</span>)}
 </div>
 <div className="line">
 <button aria-label="Like" aria-pressed={liked} onClick={()=>write([toggle(board,me.id,'like',post.id)])}><Icon name="Like" filled={liked}/>{likes.length}</button>
 <button aria-label="Comments" aria-expanded={comments} onClick={()=>setComments(!comments)}><Icon name="Comment"/>{replies.length}</button>
 <button aria-label="Share climb" onClick={()=>void share({...post,author})}><Icon name="Share"/></button>
 <button className="push" aria-label="Save post" aria-pressed={saved} onClick={()=>write([toggle(board,me.id,'save',post.id)])}><Icon name="Saved" filled={saved}/></button>
 </div>
 <h2>{post.title}</h2>
 {post.caption && <p>{post.caption}</p>}
 <div className="line">
 <button className="link" aria-expanded={show} onClick={()=>setShow(!show)}>{show?'Hide beta':'View beta'} <Icon name="arrow"/></button>
 {me.id===author.id && <button className="push muted" onClick={()=>{if(window.confirm('Delete this post and its comments?'))void write([{table:'posts',value:post,remove:true},...actions.map(value=>({table:'activity' as const,value,remove:true}))])}}>Delete</button>}
 </div>
 {show && <div className="details">
 {post.beta && <p>{post.beta}</p>}
 {move ? <><div className="line"><button disabled={!step} onClick={()=>setStep(step-1)}>←</button><b>Step {step+1} of {post.moves.length}</b><button disabled={step===post.moves.length-1} onClick={()=>setStep(step+1)}>→</button></div><p>{move.title}</p></>:!post.beta && <p>No move sequence posted.</p>}
 <small>Beta is a suggestion. Reach and grip vary.</small></div>}
 {comments && <div className="details">
 {replies.map(a=><p key={a.id}><b>{board.profiles.find(p=>p.id===a.user)?.name} </b>{a.text}</p>)}
 <form className="line" onSubmit={async e=>{e.preventDefault();if(text.trim() && await write([{table:'activity',value:{id:createId('comment'),target:post.id,user:me.id,kind:'comment',text:text.trim(),created:Date.now()}}]))setText('')}}>
 <input placeholder="Add a comment" aria-label="Add a comment" required maxLength={500} value={text} onChange={e=>setText(e.target.value)}/><button className="link">Send</button></form></div>}
 </article>
}
