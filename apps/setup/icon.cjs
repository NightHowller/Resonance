const sharp=require("sharp"),fs=require("node:fs")
const sizes=[16,20,24,32,40,48,64,128,256]
async function render(n){
 const svg='<svg width="'+n+'" height="'+n+'" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><rect width="64" height="64" rx="14" fill="#103d33"/><path d="M40 12A22 22 0 1 0 53 36M55 10v12L43 34" fill="none" stroke="#fff3db" stroke-width="'+(n<=24?7:6)+'" stroke-linecap="round" stroke-linejoin="round"/><circle cx="31" cy="32" r="5" fill="#fff3db"/></svg>'
 return sharp(Buffer.from(svg)).png().toBuffer()
}
Promise.all(sizes.map(render)).then(images=>{
 const header=Buffer.alloc(6+16*sizes.length)
 header[2]=1;header[4]=sizes.length
 let offset=header.length
 images.forEach((png,i)=>{
   const entry=6+16*i
   header[entry]=header[entry+1]=sizes[i]%256
   header[entry+4]=1;header[entry+6]=32
   header.writeUInt32LE(png.length,entry+8)
   header.writeUInt32LE(offset,entry+12)
   offset+=png.length
 })
 fs.writeFileSync(process.argv[2],Buffer.concat([header,...images]))
})
