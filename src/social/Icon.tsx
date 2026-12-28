const paths={
 Feed:'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
 Climb:'M2 20 10 4l4 8 3-5 6 13H2Zm5-10 3 2 3-2',
 Saved:'M6 3h12v18l-6-4-6 4z',
 Profile:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
 Like:'M12 21 3.6 12A5.5 5.5 0 0 1 12 5a5.5 5.5 0 0 1 8.4 7Z',
 Comment:'M21 11a9 8 0 0 1-9 8q-2 0-4-1l-5 3 1-6A9 8 0 1 1 21 11Z',
 Share:'M12 15V2m-5 5 5-5 5 5M6 10H3v11h18V10h-3',
 Add:'M12 5v14M5 12h14',
 arrow:'M4 12h16m-7-7 7 7-7 7'
}
export function Icon({name,filled=false}:{name:keyof typeof paths;filled?:boolean}){
return <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill={filled?'currentColor':'none'} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
