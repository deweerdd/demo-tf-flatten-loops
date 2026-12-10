"use strict";

/* ===================================================================
 * Each scenario has HCL source lines and a build() that returns a list
 * of "snapshots". A snapshot is everything the debugger shows at one
 * step: active line(s), scope, variables, an explanation and the data
 * panels. Items carry stable ids so the renderer can animate them
 * flying from their source (`from`) to their new home.
 * =================================================================== */

const clone = (o) => JSON.parse(JSON.stringify(o));
const q = (s) => `"${s}"`;

function recorder(panels) {
  const steps = [];
  return {
    steps,
    snap({ line, note, vars = [], scope = [], cur = [], focus = null }) {
      steps.push({
        lines: [].concat(line),
        note, vars, scope, cur, focus,
        panels: clone(panels),
      });
    },
  };
}

/* Find an item anywhere in the panels by id (searches children too). */
function findItem(panels, id) {
  const walk = (items) => {
    for (const it of items) {
      if (it.id === id) return it;
      if (it.children) { const r = walk(it.children); if (r) return r; }
    }
    return null;
  };
  for (const p of panels) { const r = walk(p.items); if (r) return r; }
  return null;
}

/* ------------------------------------------------------------------ */
/* Scenario 1: the classic nested for + flatten + for_each pattern     */
/* ------------------------------------------------------------------ */
const nestedFlatten = {
  id: "flatten",
  tab: "Nested for + flatten + for_each",
  blurb: `The most common reason to use <code>flatten()</code>: you have a map of networks, each with a list of subnets,
          and you need <b>one resource per subnet</b>. A nested <code>for</code> gives you a list <i>of lists</i>;
          <code>flatten()</code> squashes it into one list; a <code>for</code> expression turns that into a map with unique keys for <code>for_each</code>.`,
  code: [
    'locals {',
    '  networks = {',
    '    public  = { subnets = ["10.0.1.0/24", "10.0.2.0/24"] }',
    '    private = { subnets = ["10.1.1.0/24", "10.1.2.0/24", "10.1.3.0/24"] }',
    '  }',
    '',
    '  network_subnets = flatten([',
    '    for net_key, net in local.networks : [',
    '      for subnet in net.subnets : {',
    '        network_key = net_key',
    '        cidr_block  = subnet',
    '      }',
    '    ]',
    '  ])',
    '}',
    '',
    'resource "aws_subnet" "this" {',
    '  for_each = {',
    '    for s in local.network_subnets :',
    '    "${s.network_key}.${s.cidr_block}" => s',
    '  }',
    '',
    '  cidr_block = each.value.cidr_block',
    '}',
  ],
  build() {
    // Terraform iterates map keys in lexical order: private, then public.
    const nets = [
      ["private", ["10.1.1.0/24", "10.1.2.0/24", "10.1.3.0/24"]],
      ["public", ["10.0.1.0/24", "10.0.2.0/24"]],
    ];
    const input = {
      id: "input", title: "local.networks", type: "map",
      items: nets.map(([k, subs]) => ({
        id: `in-${k}`, key: k, group: true, label: "subnets",
        children: subs.map((c, j) => ({ id: `in-${k}-${j}`, text: q(c) })),
      })),
    };
    const nested = { id: "nested", title: "for result (before flatten)", type: "list of lists", items: [] };
    const flat = { id: "flat", title: "local.network_subnets", type: "list", items: [] };
    const fe = { id: "fe", title: "for_each map", type: "map", items: [] };
    const panels = [input, nested, flat, fe];
    const r = recorder(panels);
    const fieldsOf = (k, c) => [["network_key", q(k)], ["cidr_block", q(c)]];
    const objStr = (k, c) => `{ network_key = "${k}", cidr_block = "${c}" }`;

    r.snap({
      line: 7, scope: ["locals", "network_subnets"], focus: "nested",
      note: `Terraform starts evaluating <code>network_subnets</code>. The argument to <code>flatten()</code> is a
             <code>for</code> expression, so that has to be evaluated <b>first</b>.`,
    });

    nets.forEach(([k, subs], oi) => {
      const netVal = `{ subnets = [${subs.map(q).join(", ")}] }`;
      const outerVars = [["net_key", q(k)], ["net", netVal]];
      const scopeOuter = ["locals", "flatten", `for net_key (${oi + 1}/${nets.length})`];
      const group = { id: `grp-${k}`, group: true, from: `in-${k}`, children: [] };
      nested.items.push(group);
      r.snap({
        line: 8, vars: outerVars, scope: scopeOuter, cur: [`in-${k}`, group.id], focus: "input",
        note: oi === 0
          ? `<b>Outer loop, iteration 1.</b> <code>net_key = "${k}"</code>. Terraform walks map keys in
             <b>lexical order</b>, so <code>"private"</code> comes before <code>"public"</code> even though it's written second.
             A new, empty inner list is started.`
          : `<b>Outer loop, iteration ${oi + 1}.</b> <code>net_key = "${k}"</code>. Another new inner list is started.`,
      });

      subs.forEach((c, j) => {
        const vars = [...outerVars, ["subnet", q(c)]];
        const scope = [...scopeOuter, `for subnet (${j + 1}/${subs.length})`];
        r.snap({
          line: 9, vars, scope, cur: [`in-${k}-${j}`], focus: "input",
          note: `<b>Inner loop, iteration ${j + 1}/${subs.length}.</b> <code>subnet = "${c}"</code>, taken from
                 <code>net.subnets[${j}]</code>.`,
        });
        group.children.push({ id: `n-${k}-${j}`, from: `in-${k}-${j}`, fields: fieldsOf(k, c) });
        r.snap({
          line: [10, 11], vars, scope, cur: [`n-${k}-${j}`], focus: "nested",
          note: `The inner body builds an object from the loop variables and appends it to the
                 <b>inner list #${oi}</b>: <code>${objStr(k, c)}</code>.`,
        });
      });

      r.snap({
        line: 13, vars: outerVars, scope: scopeOuter, cur: [group.id], focus: "nested",
        note: `Inner loop finished. Its list of ${subs.length} objects becomes element <code>[${oi}]</code>
               of the <b>outer</b> list. Note that it is a list <i>inside</i> a list.`,
      });
    });

    r.snap({
      line: 14, scope: ["locals", "flatten"], focus: "nested",
      note: `The <code>for</code> expression is done. Its result is a <b>list of lists</b>:
             <code>[[3 objects], [2 objects]]</code>. You can't easily feed that to <code>for_each</code>,
             so now <code>flatten()</code> runs on it.`,
    });

    let fi = 0;
    nets.forEach(([k, subs], oi) => {
      subs.forEach((c, j) => {
        const src = findItem(panels, `n-${k}-${j}`);
        src.done = true;
        flat.items.push({ id: `f-${fi}`, from: src.id, fields: fieldsOf(k, c), k, c });
        r.snap({
          line: 7, scope: ["locals", "flatten"], focus: "flat",
          vars: [["element", `[${oi}][${j}]`], ["value", objStr(k, c)], ["result length", String(fi + 1)]],
          cur: [`f-${fi}`],
          note: `<code>flatten()</code> takes element <code>[${oi}][${j}]</code> out of its inner list and puts it at
                 index <code>[${fi}]</code> of a single, flat list.`,
        });
        fi++;
      });
      findItem(panels, `grp-${k}`).done = true;
    });

    r.snap({
      line: 7, scope: ["locals"], focus: "flat",
      vars: [["local.network_subnets", `list of ${fi} objects`]],
      note: `<b><code>flatten()</code> is done.</b> The nesting is gone: <code>local.network_subnets</code> is one flat
             list of ${fi} objects, each carrying the parent key it came from.`,
    });

    flat.items.forEach((it, i) => {
      const key = `${it.k}.${it.c}`;
      fe.items.push({ id: `m-${i}`, from: it.id, key: q(key), text: `s[${i}]` });
      flat.items.forEach((x, xi) => { x.done = xi < i; });
      r.snap({
        line: [19, 20], scope: ["aws_subnet.this", "for_each", `for s (${i + 1}/${fi})`], focus: "fe",
        vars: [["s", objStr(it.k, it.c)], ["key", q(key)]], cur: [it.id, `m-${i}`],
        note: `<code>for_each</code> needs a <b>map</b> (or set), so each list element gets a unique string key built
               from its fields: <code>"${key}"</code>.`,
      });
    });
    flat.items.forEach((x) => { x.done = false; });

    r.snap({
      line: 23, scope: ["aws_subnet.this"], focus: "fe",
      vars: [["instances", String(fi)], ["example", `aws_subnet.this["private.10.1.1.0/24"]`]],
      note: `<b>Done.</b> Terraform plans <b>${fi}</b> <code>aws_subnet</code> instances, one per map key.
             Because the keys are stable strings (not list indexes), adding or removing a subnet later
             only touches that one resource.`,
    });
    return r.steps;
  },
};

/* ------------------------------------------------------------------ */
/* Scenario 2: a simple for expression with a filter, list + map form */
/* ------------------------------------------------------------------ */
const simpleFor = {
  id: "for",
  tab: "Simple for loop (with if)",
  blurb: `The everyday <code>for</code> expression. <code>[ ... ]</code> produces a list, <code>{ ... }</code> produces a map,
          and an optional <code>if</code> clause filters elements out.`,
  code: [
    'variable "users" {',
    '  default = ["alice", "bob", "carol", "dave"]',
    '}',
    '',
    'locals {',
    '  # list: transform + filter',
    '  shouted = [for i, u in var.users : "${i}:${upper(u)}" if u != "bob"]',
    '',
    '  # map: element => index',
    '  user_index = { for i, u in var.users : u => i }',
    '}',
  ],
  build() {
    const users = ["alice", "bob", "carol", "dave"];
    const input = { id: "users", title: "var.users", type: "list", items: users.map((u, i) => ({ id: `u-${i}`, text: q(u) })) };
    const out = { id: "shouted", title: "local.shouted", type: "list", items: [] };
    const map = { id: "uidx", title: "local.user_index", type: "map", items: [] };
    const panels = [input, out, map];
    const r = recorder(panels);
    const mark = (n) => input.items.forEach((x, i) => { x.done = i < n && !x.skipped; });

    r.snap({
      line: 7, scope: ["locals", "shouted"], focus: "shouted",
      note: `<code>[for i, u in var.users : ...]</code> loops over the list. With two symbols, <code>i</code> is the
             <b>index</b> and <code>u</code> is the <b>value</b>.`,
    });
    users.forEach((u, i) => {
      mark(i);
      const keep = u !== "bob";
      const vars = [["i", String(i)], ["u", q(u)], ['u != "bob"', String(keep)]];
      const scope = ["locals", "shouted", `for u (${i + 1}/${users.length})`];
      r.snap({
        line: 7, vars, scope, cur: [`u-${i}`], focus: "users",
        note: `Iteration ${i + 1}: <code>i = ${i}</code>, <code>u = "${u}"</code>. First the <code>if</code> clause is checked:
               <code>"${u}" != "bob"</code> is <b>${keep}</b>.`,
      });
      if (keep) {
        const v = `${i}:${u.toUpperCase()}`;
        out.items.push({ id: `s-${i}`, from: `u-${i}`, text: q(v) });
        r.snap({
          line: 7, vars: [...vars, ["result", q(v)]], scope, cur: [`s-${i}`], focus: "shouted",
          note: `Kept. The result expression <code>"\${i}:\${upper(u)}"</code> gives <code>"${v}"</code>, which is appended.
                 Notice the original index <code>${i}</code> is preserved in the string.`,
        });
      } else {
        input.items[i].skipped = true;
        r.snap({
          line: 7, vars, scope, cur: [`u-${i}`], focus: "users",
          note: `<b>Filtered out.</b> Because the <code>if</code> is false, nothing is added for <code>"bob"</code>.
                 The output list just gets shorter, with no gaps.`,
        });
      }
    });
    mark(0);
    input.items.forEach((x) => { x.done = false; x.skipped = false; });
    r.snap({
      line: 7, scope: ["locals"], focus: "shouted",
      vars: [["local.shouted", `[${out.items.map((x) => x.text).join(", ")}]`]],
      note: `List complete: ${out.items.length} of ${users.length} elements survived the filter.`,
    });

    users.forEach((u, i) => {
      input.items.forEach((x, xi) => { x.done = xi < i; });
      map.items.push({ id: `mi-${i}`, from: `u-${i}`, key: q(u), text: String(i) });
      r.snap({
        line: 10, scope: ["locals", "user_index", `for u (${i + 1}/${users.length})`], focus: "uidx",
        vars: [["i", String(i)], ["u", q(u)], ["key => value", `"${u}" => ${i}`]], cur: [`u-${i}`, `mi-${i}`],
        note: `Map form: <code>{ for ... : KEY => VALUE }</code>. This iteration adds <code>"${u}" => ${i}</code>.
               Keys must be unique, or Terraform errors (use <code>...</code> after the value to group duplicates).`,
      });
    });
    input.items.forEach((x) => { x.done = false; });
    r.snap({
      line: 11, scope: ["locals"], focus: "uidx",
      vars: [["local.user_index", `{ ${users.map((u, i) => `${u} = ${i}`).join(", ")} }`]],
      note: `<b>Done.</b> Same input, two shapes: a filtered list and a lookup map.`,
    });
    return r.steps;
  },
};

/* ------------------------------------------------------------------ */
/* Scenario 3: flatten() on messy, deeply nested input                 */
/* ------------------------------------------------------------------ */
const deepFlatten = {
  id: "deep",
  tab: "How flatten() recurses",
  blurb: `<code>flatten()</code> is <b>recursive</b>: it walks into lists at any depth, drops empty lists entirely,
          and keeps non-list values in order.`,
  code: [
    'locals {',
    '  messy = [["a", "b"], [], ["c", ["d", "e"]], "f"]',
    '',
    '  clean = flatten(local.messy)',
    '  # => ["a", "b", "c", "d", "e", "f"]',
    '}',
  ],
  build() {
    const messy = [["a", "b"], [], ["c", ["d", "e"]], "f"];
    let n = 0;
    const toItems = (arr, path) => arr.map((v, i) => {
      const p = `${path}[${i}]`;
      return Array.isArray(v)
        ? { id: `x${n++}`, path: p, group: true, raw: v, children: toItems(v, p) }
        : { id: `x${n++}`, path: p, text: q(v), raw: v };
    });
    const input = { id: "messy", title: "local.messy", type: "list (nested)", items: toItems(messy, "messy") };
    const out = { id: "clean", title: "local.clean", type: "list", items: [] };
    const panels = [input, out];
    const r = recorder(panels);
    const show = (a) => JSON.stringify(a).replace(/,/g, ", ");

    r.snap({
      line: 4, scope: ["locals", "clean", "flatten"], focus: "messy",
      note: `<code>flatten()</code> walks <code>local.messy</code> from left to right. Watch the <b>Scope</b> panel: it grows each time flatten steps <i>into</i> a nested list.`,
    });

    const walk = (items, depth, frames) => {
      items.forEach((it) => {
        const scope = ["flatten", ...frames, it.path];
        if (it.group) {
          const raw = show(it.raw);
          r.snap({
            line: 4, scope, cur: [it.id], focus: "messy",
            vars: [["path", it.path], ["value", raw], ["depth", String(depth)], ["is list?", "true"]],
            note: it.children.length
              ? `<code>${it.path}</code> is a <b>list</b>, so flatten recurses into it (depth ${depth + 1}).`
              : `<code>${it.path}</code> is an <b>empty list</b>. It contributes nothing to the result and simply disappears.`,
          });
          walk(it.children, depth + 1, [...frames, it.path]);
          it.done = true;
        } else {
          it.done = true;
          out.items.push({ id: `o-${it.id}`, from: it.id, text: it.text });
          r.snap({
            line: 4, scope, cur: [`o-${it.id}`], focus: "clean",
            vars: [["path", it.path], ["value", it.text], ["depth", String(depth)], ["is list?", "false"]],
            note: `<code>${it.path}</code> = <code>${it.text}</code> is not a list, so it is appended to the result at index
                   <code>[${out.items.length - 1}]</code>${depth > 1 ? `. It was ${depth} levels deep, and that nesting is gone now` : ""}.`,
          });
        }
      });
    };
    walk(input.items, 1, []);

    r.snap({
      line: 5, scope: ["locals"], focus: "clean",
      vars: [["local.clean", show(["a", "b", "c", "d", "e", "f"])]],
      note: `<b>Done.</b> Every non-list value, in its original left-to-right order, in one flat list.
             Note that flatten works on <b>lists/tuples</b>; to flatten a map, convert it with a <code>for</code> first (see the first tab).`,
    });
    return r.steps;
  },
};

const SCENARIOS = [nestedFlatten, simpleFor, deepFlatten];

/* ===================================================================
 * Rendering
 * =================================================================== */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

function highlight(line) {
  const re = /("(?:[^"\\]|\\.)*")|(#.*$)|\b(for|in|if|locals|resource|variable|default|for_each)\b|\b(flatten|upper)\b(?=\()|\b(\d+)\b/g;
  let out = "", last = 0, m;
  while ((m = re.exec(line))) {
    out += esc(line.slice(last, m.index));
    const cls = m[1] ? "str" : m[2] ? "com" : m[3] ? "kw" : m[4] ? "fn" : "num";
    out += `<span class="t-${cls}">${esc(m[0])}</span>`;
    last = re.lastIndex;
  }
  return out + esc(line.slice(last));
}

const state = { scenario: null, steps: [], i: 0, timer: null, prevIds: new Set() };

function renderCode() {
  $("code").innerHTML = state.scenario.code
    .map((l, i) => `<div class="line" data-line="${i + 1}"><span class="gut">${i + 1}</span><span class="src">${highlight(l) || " "}</span></div>`)
    .join("");
}

function renderItem(it, idx, cur) {
  const cls = ["item"];
  if (it.group) cls.push("group");
  if (cur.includes(it.id)) cls.push("current");
  if (it.done) cls.push("done");
  if (it.skipped) cls.push("skipped");
  const idxHtml = idx != null ? `<span class="idx">[${idx}]</span>` : "";
  const keyHtml = it.key != null ? `<span class="key">${esc(it.key)}</span><span class="arrow">${it.group ? "=" : "=&gt;"}</span>` : "";
  const fromAttr = it.from ? ` data-from="${it.from}"` : "";
  if (it.group) {
    const kids = it.children.map((c, ci) => renderItem(c, ci, cur)).join("");
    const label = it.label ? `<span>${esc(it.label)} = [</span>` : `<span>[</span>`;
    return `<div class="${cls.join(" ")}" data-id="${it.id}"${fromAttr}><div class="head">${idxHtml}${keyHtml}${label}</div><div class="children">${kids}</div></div>`;
  }
  const val = it.fields
    ? `<div class="fields">${it.fields.map(([f, v]) => `<div><span class="f">${f}</span> = <span class="str">${esc(v)}</span></div>`).join("")}</div>`
    : `<span class="${/^"/.test(it.text) ? "str" : ""}">${esc(it.text)}</span>`;
  return `<div class="${cls.join(" ")}" data-id="${it.id}"${fromAttr}>${idxHtml}${keyHtml}<span class="val">${val}</span></div>`;
}

function render(animate) {
  const step = state.steps[state.i];
  const prev = state.steps[state.i - 1];

  // Remember where every item was so new ones can fly from their source.
  const oldRects = new Map();
  if (animate) document.querySelectorAll("#panels [data-id]").forEach((el) => oldRects.set(el.dataset.id, el.getBoundingClientRect()));

  // Code
  document.querySelectorAll(".line.active").forEach((el) => el.classList.remove("active"));
  step.lines.forEach((n) => {
    const el = document.querySelector(`.line[data-line="${n}"]`);
    if (el) el.classList.add("active");
  });
  const first = document.querySelector(`.line[data-line="${step.lines[0]}"]`);
  if (first) first.scrollIntoView({ block: "nearest" });

  // Scope / call stack
  $("scope").innerHTML = step.scope.length
    ? step.scope.map((f) => `<span class="frame">${esc(f)}</span>`).join('<span class="sep">›</span>')
    : '<span class="frame">module root</span>';

  // Variables
  const prevVars = new Map((prev ? prev.vars : []).map(([k, v]) => [k, v]));
  $("vars").innerHTML = step.vars.length
    ? step.vars.map(([k, v]) => `<tr class="${animate && prevVars.get(k) !== v ? "changed" : ""}"><td class="k">${esc(k)}</td><td class="v">${esc(v)}</td></tr>`).join("")
    : '<tr class="empty"><td>No loop variables in scope</td></tr>';

  $("note").innerHTML = step.note;

  // Data panels
  $("panels").innerHTML = step.panels.map((p) => {
    const isMap = p.type.startsWith("map");
    const body = p.items.length
      ? p.items.map((it, i) => renderItem(it, isMap ? null : i, step.cur)).join("")
      : `<div class="empty">${isMap ? "{ }" : "[ ]"}  (nothing yet)</div>`;
    return `<div class="panel ${step.focus === p.id ? "focus" : ""}"><div class="pane-title"><span>${esc(p.title)}</span><span class="type">${esc(p.type)}</span></div><div class="body">${body}</div></div>`;
  }).join("");

  // Animate newly appeared items
  const ids = new Set();
  document.querySelectorAll("#panels [data-id]").forEach((el) => {
    ids.add(el.dataset.id);
    if (!animate || state.prevIds.has(el.dataset.id)) return;
    const src = el.dataset.from && oldRects.get(el.dataset.from);
    if (src) {
      const dst = el.getBoundingClientRect();
      const dx = src.left - dst.left, dy = src.top - dst.top;
      el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)`, opacity: 0.4, boxShadow: "0 0 0 2px #f5c84c" },
         { transform: "none", opacity: 1 }],
        { duration: Math.min(650, +$("speed").value * 0.7), easing: "cubic-bezier(.2,.8,.2,1)" });
    } else {
      el.classList.add("pop");
    }
  });
  state.prevIds = ids;

  // Controls
  const last = state.steps.length - 1;
  $("scrub").max = last;
  $("scrub").value = state.i;
  $("counter").textContent = `${state.i + 1} / ${state.steps.length}`;
  $("btn-back").disabled = $("btn-reset").disabled = state.i === 0;
  $("btn-next").disabled = $("btn-end").disabled = state.i === last;
}

function go(i, animate = false) {
  state.i = Math.max(0, Math.min(state.steps.length - 1, i));
  render(animate);
}

function stop() {
  clearInterval(state.timer);
  state.timer = null;
  $("btn-play").textContent = "▶ Play";
}

function play() {
  if (state.i === state.steps.length - 1) go(0);
  $("btn-play").textContent = "⏸ Pause";
  state.timer = setInterval(() => {
    if (state.i >= state.steps.length - 1) return stop();
    go(state.i + 1, true);
  }, +$("speed").value);
}

function loadScenario(s) {
  stop();
  state.scenario = s;
  state.steps = s.build();
  state.prevIds = new Set();
  $("blurb").innerHTML = s.blurb;
  document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.id === s.id));
  history.replaceState(null, "", `#${s.id}`);
  renderCode();
  go(0);
}

/* ---------- wiring ---------- */
$("tabs").innerHTML = SCENARIOS.map((s) => `<button role="tab" data-id="${s.id}">${esc(s.tab)}</button>`).join("");
$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) loadScenario(SCENARIOS.find((s) => s.id === b.dataset.id));
});
$("btn-next").onclick = () => { stop(); go(state.i + 1, true); };
$("btn-back").onclick = () => { stop(); go(state.i - 1); };
$("btn-reset").onclick = () => { stop(); go(0); };
$("btn-end").onclick = () => { stop(); go(state.steps.length - 1); };
$("btn-play").onclick = () => (state.timer ? stop() : play());
$("scrub").oninput = (e) => { stop(); go(+e.target.value); };
$("speed").onchange = () => { if (state.timer) { stop(); play(); } };

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input, select, textarea")) return;
  const map = { ArrowRight: "btn-next", ArrowLeft: "btn-back", Home: "btn-reset", End: "btn-end", " ": "btn-play" };
  if (map[e.key]) { e.preventDefault(); $(map[e.key]).click(); }
});

loadScenario(SCENARIOS.find((s) => `#${s.id}` === location.hash) || SCENARIOS[0]);
