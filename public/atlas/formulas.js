const delimiters = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$|(?<!\\)\$([^$\r\n]+?)(?<!\\)\$|(?<!\\)\\\[([\s\S]+?)\\\]|(?<!\\)\\\((.+?)\\\)/g;

export function formulaParts(value) {
  const text = String(value ?? '');
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(delimiters)) {
    const index = match.index;
    if (index > start) parts.push({type:'text', value:text.slice(start,index)});
    const display = match[1] !== undefined || match[3] !== undefined;
    parts.push({type:'formula', value:(match[1] ?? match[2] ?? match[3] ?? match[4]).trim(), display, original:match[0]});
    start = index + match[0].length;
  }
  if (start < text.length) parts.push({type:'text', value:text.slice(start)});
  return parts;
}

