const origin='https://engeniuslab.net';
const privatePage=/\/(?:login|sign-in|auth|account|settings|profile|billing)(?:[/?#]|$)/i;
const privateUi=[
  'iframe','input[type=password]','input[type=email]','input[type=tel]',
  'input[name*=password i]','input[name*=token i]','input[name*=email i]',
  '[autocomplete=username]','[autocomplete=one-time-code]','[autocomplete=current-password]',
  '[autocomplete=new-password]','[data-private]','[data-sensitive]','[class*=user-email]',
  '[class*=account-email]','[class*=user-avatar]','[class*=user-name]'
].join(',');
const email=/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const secretText=/\b(?:bearer\s+[\w.-]{12,}|sk-[\w-]{12,})\b/i;
export const shotKinds={result:'成功结果',issue:'异常现场',partial:'待核对现场',step:'操作过程',detail:'历史局部截图'};
export const outcomeShot=status=>status==='verified'?'result':status==='partial'?'partial':'issue';
export const isEvidenceId=id=>typeof id==='string'&&/^[a-z]+-\d+$/.test(id);
export const validPicture=s=>isEvidenceId(s?.id)&&s.png===`evidence/${s.id}.png`;
export function shotFor(s){
  if(!validPicture(s))return null;
  const kind=Object.hasOwn(shotKinds,s.capture?.kind)?s.capture.kind:'detail';
  return {id:s.id,kind,label:shotKinds[kind],action:s.action,observation:s.observation};
}
export function canCapture(p){
  try{
    const url=new URL(p.url());
    return url.origin===origin&&!privatePage.test(url.pathname)&&!(p.isClosed?.());
  }catch{return false}
}
export async function contextualShot(p,label){
  if(!canCapture(p)||typeof p.screenshot!=='function')return {reason:'没有可安全留图的测评页面'};
  const seen=p.url();
  try{
    // Put the observed control in the viewport when it is still present.
    if(typeof label==='string'&&label.length>0&&label.length<100){
      const anchor=p.getByText(label,{exact:true}).filter({visible:true}).first();
      if(await anchor.isVisible().catch(()=>false)){
        await anchor.scrollIntoViewIfNeeded({timeout:850}).catch(()=>{});
      }
    }
    const mask=[p.locator(privateUi),p.getByText(email),p.getByText(secretText)];
    const data=await p.screenshot({type:'png',fullPage:false,scale:'css',timeout:4000,caret:'hide',
      animations:'allow',mask,maskColor:'#24322f'});
    if(p.url()!==seen||!canCapture(p))return {reason:'截图时页面已离开测评范围'};
    const viewport=p.viewportSize()||{};
    return {data,width:viewport.width,height:viewport.height};
  }catch{return {reason:'当前页面截图不可用'}}
}
