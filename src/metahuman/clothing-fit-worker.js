// One job: fits a downloaded garment to the character, then finds the skin which
// it hides. A garment without the body it was made on is worn as it is, and the
// result tells which halves of the built-in one it replaces. The page ends the
// Worker to cancel.
import {fitClothing,wearAsStored} from './clothing-fit.js'
import {clothingMask} from './clothing-mask.js'
import {outfitSkin} from './body-mask.js'

const memory='Could not fit this garment. Close other projects and try again.'

export function createJob(post,{fit=fitClothing,mask=clothingMask,wear=wearAsStored,cover=outfitSkin}={}){
  return ({clothing,model,headVertices,poses,authorMask,template})=>{
    try{
      post({progress:'fit'})
      const asStored=clothing.body===null
      const {positions,skin,measured}=(asStored?wear:fit)(clothing,model)
      post({progress:'mask'})
      const input={garment:clothing.garment,fitted:{positions,skin},model,headVertices,poses}
      const covered=asStored?cover({...input,authorMask,template},mask):{mask:mask(input)}
      post({result:{positions,skin,measured,...covered}},[positions.buffer,skin.indices.buffer,skin.weights.buffer])
    }catch(e){
      post({error:e instanceof RangeError?memory:String(e?.message??e).slice(0,300)})
    }
  }
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  const run=createJob((message,transfer)=>self.postMessage(message,transfer))
  self.onmessage=({data})=>run(data)
}
