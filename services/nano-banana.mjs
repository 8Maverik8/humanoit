const model='models/gemini-nano-banana-3:generateContent'

// Build the request only. Each caller sends it, because receipts, cancellation
// and error messages are different for each one. A Gemini key has priority over
// a Google Cloud project.
export function imageRequest({key,project,token,parts,aspectRatio,imageSize}){
  const url=key?'https://generativelanguage.googleapis.com/v1beta/'+model:
    'https://aiplatform.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/locations/global/publishers/google/'+model
  const auth=key?{'x-goog-api-key':key}:{Authorization:'Bearer '+token}
  return {url,init:{
    method:'POST',
    headers:{'Content-Type':'application/json',...auth},
    body:JSON.stringify({
      contents:[{role:'user',parts}],
      generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio,imageSize}}
    })
  }}
}
