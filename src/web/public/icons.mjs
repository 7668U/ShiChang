// Outline icon vocabulary. Every icon is decorative; its control supplies the name.
const drawings={
  plus:'<path d="M12 5v14m-7-7h14"/>',
  'arrow-up-right':'<path d="M7 17 17 7M7 7h10v10"/>',
  'arrow-right':'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  'arrow-up':'<path d="M12 19V5m-6 6 6-6 6 6"/>',
  message:'<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.6-3.1A7.5 7.5 0 1 1 20 11.5Z"/><path d="M9 11.5h6"/>',
  file:'<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5M9 13h6m-6 4h6"/>',
  layout:'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M9 5v14m3-9h5"/>',
  folder:'<path d="M3.5 6.5h6l2 2H20a1 1 0 0 1 1 1v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V7a.5.5 0 0 1 .5-.5Z"/>',
  'chevron-right':'<path d="m10 7 5 5-5 5"/>',
  device:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  globe:'<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c-4.7 4.5-4.7 12.5 0 17 4.7-4.5 4.7-12.5 0-17Z"/>',
  key:'<circle cx="8.2" cy="10.2" r="4.2"/><path d="m11.5 13.4 6.6 6.6 2.9-2.9-2-2-1.6 1.6"/>',
  lock:'<rect x="5.5" y="10" width="13" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/>',
  route:'<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 6h8a3 3 0 0 1 0 6H8a3 3 0 0 0 0 6h8"/>',
  info:'<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5m0-8h.01"/>',
  shield:'<path d="M12 3 5 6v5c0 4 2.7 7.1 7 10 4.3-2.9 7-6 7-10V6l-7-3Z"/><path d="m9.5 12 1.8 1.8 3.2-3.6"/>',
  check:'<path d="m5.5 12 4 4 9-9"/>',
  chevron:'<path d="m7 9 5 5 5-5"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  back:'<path d="M20 12H4m6-6-6 6 6 6"/>',
  download:'<path d="M12 4v11m-5-5 5 5 5-5M5 16v4h14v-4"/>'
};
export function icon(name){
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(drawings[name]||'')+'</svg>';
}
