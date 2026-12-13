
                          
              
                                
                      
               
                                                                    
 

const ENTITIES                         = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unescapeXml = (s        ) =>
  s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e        ) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e]);
export const escapeXml = (s        ) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function parseXml(src        )          {
  const root          = { tag: "#document", attrs: {}, children: [], text: "", line: 1 };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*"[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let m                        ;
  let line = 1, last = 0;
  while ((m = re.exec(src))) {
    for (let i = last; i < m.index; i++) if (src.charCodeAt(i) === 10) line++;
    last = m.index;
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { top.text += unescapeXml(m[5]); continue; }
    if (m[0].startsWith("<!--") && /--|-$/.test(m[0].slice(4, -3))) throw new Error(`line ${line}: "--" inside a comment (not allowed in XML; LightBurn rejects the file)`);
    if (!m[2]) continue; // comment or declaration
    if (m[1]) {
      if (top.tag !== m[2]) throw new Error(`line ${line}: </${m[2]}> closes <${top.tag}>`);
      stack.pop();
      continue;
    }
    const node          = { tag: m[2], attrs: {}, children: [], text: "", line };
    for (const a of m[3].matchAll(/([\w.:-]+)\s*=\s*"([^"]*)"/g)) node.attrs[a[1]] = unescapeXml(a[2]);
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  if (stack.length > 1) throw new Error(`unclosed <${stack[stack.length - 1].tag}>`);
  const leftover = src.replace(re, "").trim();
  if (leftover) throw new Error(`not well-formed XML near: ${leftover.slice(0, 40)}`);
  return root;
}

export const child = (n         , tag        ) => n.children.find((c) => c.tag === tag);
export const childrenOf = (n         , tag        ) => n.children.filter((c) => c.tag === tag);
