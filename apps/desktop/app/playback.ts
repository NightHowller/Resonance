export function formatDuration(ms:number){
 const seconds=Math.floor(ms/1000)
 return Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0")
}
export function formatLongDuration(ms:number){
 const minutes=Math.floor(ms/60000)
 return (minutes>=60?Math.floor(minutes/60)+" hr ":"")+minutes%60+" min"
}
export function fisherYates<T>(items:T[]){
 const result=items.slice()
 for(let i=result.length-1;i>0;i--){
   const j=Math.floor(Math.random()*(i+1))
   ;[result[i],result[j]]=[result[j],result[i]]
 }
 return result
}
