// The /api/docs page: reads /api/openapi.json and lists every route, grouped, with the fields each one takes.
// Plain script with no build step or outside libraries, so it works offline and under a strict content policy.
(() => {
  const app = document.getElementById('app');
  const q = document.getElementById('q');

  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else node.setAttribute(k, v);
    }
    for (const c of children.flat(Infinity)) if (c != null && c !== false) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return node;
  };

  // Just enough Markdown for the descriptions: **bold**, `code` and "- " lists.
  const inline = (text) => {
    const out = [];
    const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
    let last = 0;
    for (const m of text.matchAll(re)) {
      out.push(text.slice(last, m.index));
      out.push(m[0].startsWith('**') ? el('strong', {}, m[0].slice(2, -2)) : el('code', {}, m[0].slice(1, -1)));
      last = m.index + m[0].length;
    }
    out.push(text.slice(last));
    return out;
  };
  const markdown = (text) => {
    const box = el('div', { class: 'md' });
    let list = null;
    for (const line of text.split('\n')) {
      if (line.startsWith('- ')) {
        list ??= box.appendChild(el('ul'));
        list.append(el('li', {}, inline(line.slice(2))));
      } else {
        list = null;
        if (line.trim()) box.append(el('p', {}, inline(line)));
      }
    }
    return box;
  };

  const typeOf = (s) => {
    if (!s) return '';
    const types = [].concat(s.type ?? []).filter((t) => t !== 'null');
    if (s.enum) return `one of: ${s.enum.join(', ')}`;
    if (types.includes('array')) return `list of ${typeOf(s.items) || 'values'}`;
    return types.join(' or ') || 'any';
  };
  const notes = (s) => {
    const n = [];
    if ([].concat(s.type ?? []).includes('null')) n.push('can be null');
    if (s.pattern === '^\\d{4}-\\d{2}-\\d{2}$') n.push('a date, YYYY-MM-DD');
    else if (s.pattern) n.push(`matches ${s.pattern}`);
    if (s.maxItems) n.push(`up to ${s.maxItems}`);
    if (s.maxLength) n.push(`up to ${s.maxLength} characters`);
    if (s.minimum != null) n.push(`at least ${s.minimum}`);
    if (s.maximum != null) n.push(`at most ${s.maximum}`);
    if (s.description) n.push(s.description);
    return n.join('; ');
  };

  const fieldsTable = (schema, inName) => {
    const props = schema?.properties;
    if (!props || !Object.keys(props).length) return null;
    const required = new Set(schema.required ?? []);
    return el(
      'table',
      {},
      el('thead', {}, el('tr', {}, el('th', {}, inName), el('th', {}, 'Type'), el('th', {}, 'Notes'))),
      el(
        'tbody',
        {},
        Object.entries(props).map(([name, s]) =>
          el('tr', {}, el('td', {}, el('code', {}, name), required.has(name) ? el('span', { class: 'req' }, ' required') : null), el('td', {}, typeOf(s)), el('td', {}, notes(s))),
        ),
      ),
    );
  };

  const operation = (method, path, op) => {
    const params = (op.parameters ?? []).filter((p) => p.in === 'path');
    const query = (op.parameters ?? []).filter((p) => p.in === 'query');
    const body = op.requestBody?.content?.['application/json']?.schema;
    const anchor = op.operationId;
    const details = el(
      'details',
      { class: 'op', id: anchor, 'data-search': `${method} ${path} ${op.summary} ${op.description ?? ''}`.toLowerCase() },
      el('summary', {}, el('span', { class: `m m-${method}` }, method.toUpperCase()), el('code', { class: 'path' }, path), el('span', { class: 'sum' }, op.summary)),
      op.description ? el('p', {}, op.description) : null,
      params.length ? el('p', { class: 'params' }, 'Path: ', params.map((p, i) => [i ? ', ' : '', el('code', {}, `{${p.name}}`)])) : null,
      query.length ? fieldsTable({ properties: Object.fromEntries(query.map((p) => [p.name, p.schema])), required: query.filter((p) => p.required).map((p) => p.name) }, 'Query') : null,
      body ? (fieldsTable(body, 'Body field') ?? el('p', { class: 'muted' }, 'Takes a JSON object body.')) : null,
      el('p', { class: 'muted' }, el('a', { href: `#${anchor}` }, 'Link to this route')),
    );
    return details;
  };

  const render = (spec) => {
    app.textContent = '';
    app.append(el('p', { class: 'ver' }, `Version ${spec.info.version}. `, el('a', { href: '/api/openapi.json' }, 'OpenAPI 3.1 document'), ' for code generators, Postman or Insomnia.'));
    app.append(markdown(spec.info.description));
    const byTag = new Map((spec.tags ?? []).map((t) => [t.name, []]));
    for (const [path, ops] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(ops)) {
        const tag = op.tags?.[0] ?? 'Other';
        if (!byTag.has(tag)) byTag.set(tag, []);
        byTag.get(tag).push(operation(method, path, op));
      }
    }
    const nav = el('nav', {}, [...byTag.keys()].map((t) => el('a', { href: `#tag-${t.replace(/\W+/g, '-')}` }, t)));
    app.append(nav);
    for (const [tag, ops] of byTag) {
      app.append(el('section', { class: 'tag' }, el('h2', { id: `tag-${tag.replace(/\W+/g, '-')}` }, tag, el('small', {}, ` ${ops.length}`)), ops));
    }
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (target instanceof HTMLDetailsElement) {
      target.open = true;
      target.scrollIntoView();
    }
  };

  q.addEventListener('input', () => {
    const term = q.value.trim().toLowerCase();
    for (const op of document.querySelectorAll('.op')) op.hidden = !!term && !op.dataset.search.includes(term);
    for (const sec of document.querySelectorAll('section.tag')) sec.hidden = !sec.querySelector('.op:not([hidden])');
  });

  fetch('/api/openapi.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(render)
    .catch((e) => {
      app.textContent = `Couldn't load the API description: ${e.message}`;
    });
})();
