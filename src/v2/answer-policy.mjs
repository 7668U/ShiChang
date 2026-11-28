const words=['library','training','student','research','centre','garden','meeting','market','journey','museum','history'];

// Listening has no ASR in this runner. Use deliberate non-empty fixture inputs to
// check the browser workflow, and keep its score separate from listening accuracy.
export function controlledListeningAnswers(descriptors){
  return descriptors.map((q,i)=>q.type==='blank'?words[i%words.length]:
    q.choices.length?1+(i%q.choices.length):'');
}

export function examCompleteness(sheets,parts,expectedParts){
  const used=sheets.reduce((n,s)=>n+s.used,0),total=sheets.reduce((n,s)=>n+s.total,0);
  const countOK=parts.length===expectedParts&&new Set(parts).size===expectedParts&&sheets.length===expectedParts;
  const ready=countOK&&sheets.every(s=>s.total>0&&s.used===s.total);
  return {ready,used,total,sections:parts.length,expectedParts};
}

export function playbackAdvanced(before,after,minimum=0.2){
  return !!(before&&after&&before.source&&before.source===after.source&&!after.paused
    &&Number.isFinite(before.current)&&Number.isFinite(after.current)&&after.current-before.current>=minimum);
}

export const answerText=v=>String(v??'').replace(/[\u00a0\s]+/g,' ').trim();
