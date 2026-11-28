const fullScope='(?:完整(?:的)?(?:产品)?(?:体验|测评|测试)|全站(?:的)?(?:体验|测评|测试|检查))';
const verb='(?:启动|开始|发起|执行|跑(?:一下|一遍|一轮)?|做(?:一次|一轮)?|进行)';
const lead='(?:我想要|我想|我要|我需要|请你|请|麻烦你|帮我|现在就|现在|直接|马上|重新|就|那就|好的|好|可以){0,6}';
const startFull=new RegExp('^'+lead+verb+'(?:一轮|一次)?'+fullScope+'(?:一下|一遍)?(?:吧|啊|呀|哈)?$');
const startEnglish=/^(?:please\s+)?(?:start|launch|run)\s+(?:(?:a|the)\s+)?(?:full|complete)\s+(?:evaluation|review|assessment|experience)(?:\s+(?:now|please))?$/i;
const startSelected=/^(?:好(?:的|啊)?|嗯|可以(?:开始)?|行|同意|确认(?:开始|启动)?|(?:开始|继续|启动)(?:吧|测评|测试|体验|补测)?|就按这个来|yes|go ahead)$/i;
const decline=/^(?:(?:先|暂时|今天|现在|还是|请)(?:不|别|不要|不用)|(?:不|别)(?:要|用)?)(?:\s|启动|开始|发起|继续|测评|测试|需要|想|做|跑|进行|完整|全站|体验|了|吧|$)/;
const ask=/[？?]|^(?:能|可以|怎么|如何|请问|有哪些|会不会|什么是|启动完整体验前|开始完整体验前)/;

// Only a clear command or a reply to the current proposal can authorize a run.
export function chatIntent(text, offered=false){
  const phrase=text.trim().replace(/[。.!！\s]+$/,'');
  if(decline.test(phrase))return {kind:'decline'};
  if(/[？?]/.test(phrase))return {kind:'question'};
  // "好，启动完整体验" is part of the command, while a trailing focus is optional.
  const withFocus=phrase.match(/^(.*?)[，,；;]\s*((?:并\s*)?(?:重点(?:关注|检查|看看?|测评?)|优先(?:关注|检查|看看?|测评?)|尤其(?:关注|看看?)|先看))\s*(.+)$/);
  const head=(withFocus?.[1]||phrase).trim();
  const focus=withFocus?.[3]?.trim();
  const conditional=focus&&/如果|假如|只要|除非|前提|的话|之后再|好了再|就再|先别|先不要|(?:不|别|不用|再)(?:启动|开始|发起)|是否可以启动/.test(focus);
  if(!conditional&&(startFull.test(head.replace(/[，,\s]+/g,''))||startEnglish.test(head)))return {kind:'full',focus:focus?withFocus[2]+focus:undefined};
  if(offered&&startSelected.test(phrase))return {kind:'selected'};
  if(ask.test(phrase)||startSelected.test(phrase)||(/^(?:先|等|如果|假如|除非|「|“|")/.test(phrase)&&/(?:启动|开始|完整体验|完整测评)/.test(phrase))
    ||/(?:启动|开始|发起).{0,8}(?:完整体验|完整测评|全站测试)/.test(phrase))return {kind:'question'};
  return {kind:'focus'};
}
