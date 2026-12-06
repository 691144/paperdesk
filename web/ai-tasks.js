/* PaperDesk — task planning with AI (the prompts that IzzyTasks had), on whichever text model is set up:
 * the on-device model, or the cloud model when it is on (AI settings → Cloud model).
 *
 * They are listed under the note's "Plan…" entry (with the checklist and step actions of ai.js),
 * not as separate menu entries.
 *
 *   Generate subtasks   a card or checklist item → 2–7 concrete steps
 *   How-to guide        the same, as a short list of actions
 *   Task results        a draft, examples or a template that does the task
 *   From a goal         a goal → a new Kanban column of 3–7 cards
 *   More cards          more cards for an existing column
 */
(function () {
  const A = window.PaperDeskApp, AI = window.PaperDeskAI, K = window.PDColumns;
  if (!A || !AI || !AI.run || !K) return;
  const { esc, toast, promptText, ownerBoard, homeBoard } = A;
  const KB = () => window.PaperDeskColumns;
  const T = () => window.PaperDeskTasks;

  const S = { type: 'string' };
  const STEP = { type: 'object', properties: { title: S, description: S }, required: ['title'] };
  const SCHEMA = {
    steps: { type: 'object', properties: { steps: { type: 'array', items: STEP, maxItems: 7 } }, required: ['steps'] },
    plan: { type: 'object', properties: { column: S, tasks: { type: 'array', items: STEP, maxItems: 7 } }, required: ['column', 'tasks'] },
    result: { type: 'object', properties: { result: S, summary: S }, required: ['result', 'summary'] },
  };
  const P = {
    steps: 'You are an expert project planner. Break the task below into 2 to 7 specific, actionable steps that someone can follow exactly, in order. Each step has a title that starts with a verb (at most 7 words) and, only when the title is not enough, a description of one or two sentences with the key detail (a command, a name, a web address).',
    howto: 'You are an expert project planner. Write a short how-to guide for the task below: 2 to 7 actions in order. Each title is very short (2 to 5 words) and starts with a verb. Leave the description empty unless an action really needs one detail.',
    plan: 'You are an expert project planner. Break the goal below into 3 to 7 clear, actionable tasks in a logical order. Each task has a title that starts with a verb (at most 7 words) and, only when needed, a one or two sentence description. Also give "column": a short name for this group of tasks (at most 4 words).',
    more: 'You are an expert project planner. Suggest 3 to 6 more tasks for the list below. Do not repeat or rephrase the tasks already there. Each task has a title that starts with a verb (at most 7 words) and, only when needed, a one or two sentence description.',
    result: 'You produce tangible results for a task: the actual draft, examples, a ready-to-use template, or the concrete information the task asks for, so the user can use it directly. Put the usable content in "result" (plain text, short headings and lists are fine). Put one sentence in "summary" saying what you made. If something needs facts you do not know for sure (current prices, opening hours, specific addresses), say what to check instead of inventing it.',
  };

  const deskOf = (n) => ownerBoard(n.id) || homeBoard();
  // The real model name (Claude, a GPT model, a model on this computer…), from ai.js.
  const who = () => `${AI.madeBy ? AI.madeBy() : 'Made on this device'}. Undo (Ctrl Z) takes it back.`;
  // The same cleaning as ai.js: no bullet or "1." in front, but "2 eggs" keeps its 2; no repeats.
  function steps(j) {
    const seen = new Set();
    return (j.steps || j.tasks || []).map((s) => ({ title: AI.cleanTasks([String(s?.title ?? '')])[0] || '', description: String(s?.description || '').trim() }))
      .filter((s) => { const k = s.title.toLowerCase(); if (!s.title || seen.has(k)) return false; seen.add(k); return true; });
  }
  const copy = (text) => AI.copy(text);
  function taskText(title, body, extra) {
    return [`Title: ${title || 'Untitled'}`, body && `Description: ${body.slice(0, 3000)}`, extra && `The user asks: "${extra}"`].filter(Boolean).join('\n');
  }
  const listHtml = (list) => `<ol class="ai-tasks">${list.map((s) => `<li><b>${esc(s.title)}</b>${s.description ? `<br/><small>${esc(s.description)}</small>` : ''}</li>`).join('')}</ol>${list.length ? '' : '<p class="sd-note">Nothing came back. Try again, or add more detail to the task.</p>'}`;
  const ask = (title, label) => promptText(title, label, '', 'Go', 'Optional — e.g. focus on the research, 3 steps only');

  /* ------------------------------------------------------------ new cards next to a note or in a column */
  function addCards(board, colId, list, near) {
    const made = [];
    for (const [k, s] of list.entries()) {
      const o = { title: s.title, body: s.description || '' };
      if (near) Object.assign(o, { x: near.x + near.w + 24, y: near.y + k * 170 });
      made.push(KB() ? KB().createCard(board, colId, o) : A.addNote({ type: 'text', ...o }));
    }
    return made;
  }

  /* ------------------------------------------------------------ steps for a note */
  async function noteSteps(n, howto = false) {
    const extra = await ask(howto ? 'How-to guide' : 'Generate subtasks', 'Anything to focus on?');
    if (extra == null) return;
    AI.run({ title: howto ? 'Writing a how-to guide…' : 'Generating subtasks…', phase: 'Planning', exec: async (io) => {
      const j = await AI.chatJSON(AI.msgs(`${howto ? P.howto : P.steps}\n\n${taskText(n.title, n.type === 'checklist' ? n.tasks.map((t) => '- ' + t.title).join('\n') : n.body, extra)}`), SCHEMA.steps, { onText: io.onText, signal: io.signal, maxTokens: 900, penalty: 0.4 });
      const list = steps(j);
      const board = deskOf(n), colId = K.colOf(board, n);
      const acts = [{ label: 'Copy', run: () => copy(list.map((s, i) => `${i + 1}. ${s.title}${s.description ? ' — ' + s.description : ''}`).join('\n')) }];
      if (n.type === 'checklist') acts.push({ label: 'Add to this checklist', primary: true, run: () => { A.change(() => { n.tasks.push(...list.map((s) => ({ title: s.title, done: false }))); }); toast(`${list.length} items added`, true); } });
      else {
        acts.push({ label: 'Add as cards', run: () => { A.change(() => { addCards(board, colId, list, n); }); toast(`${list.length} cards added`, true); } });
        acts.push({ label: 'Add a checklist card', primary: true, run: () => {
          A.change(() => {
            const o = { type: 'checklist', title: `${howto ? 'How to' : 'Steps'}: ${n.title || 'task'}`, tasks: list.map((s) => ({ title: s.title, done: false })), h: Math.min(420, 110 + list.length * 26), x: n.x + n.w + 24, y: n.y };
            if (KB()) KB().createCard(board, colId, o); else A.addNote(o);
          });
          toast('Checklist added', true);
        } });
      }
      return { title: howto ? `How to: ${n.title || 'task'}` : `Subtasks: ${n.title || 'task'}`, html: listHtml(list), actions: acts, foot: who() };
    } });
  }

  /* ------------------------------------------------------------ task results */
  async function results(n, item = null) {
    const title = item ? item.title : n.title;
    const extra = await promptText('Task results', 'Anything specific you want? (optional)', '', 'Go', 'e.g. 3 examples, a short email, focus on Greece');
    if (extra == null) return;
    AI.run({ title: 'Working on the task…', phase: 'Writing', exec: async (io) => {
      const body = item ? `This is one step of the checklist "${n.title}".` : (n.type === 'checklist' ? n.tasks.map((t) => '- ' + t.title).join('\n') : n.body);
      const j = await AI.chatJSON(AI.msgs(`${P.result}\n\n${taskText(title, body, extra)}`), SCHEMA.result, { onText: io.onText, signal: io.signal, maxTokens: 1800 });
      const out = String(j.result || '').trim();
      if (!out) throw new Error('Nothing came back. Try again, or add more detail to the task.');
      const res = AI.textResult(`Results: ${title || 'task'}`, out, n, n.type === 'checklist' ? null : 'append');
      if (j.summary) res.html = `<p class="sd-note">${esc(j.summary)}</p>` + res.html;
      if (n.type === 'checklist') res.actions.forEach((a) => { a.primary = false; });
      if (n.type === 'checklist') res.actions.push({ label: 'Add to the checklist notes', primary: true, run: () => { A.change(() => { n.body = (n.body ? n.body.replace(/\s*$/, '') + '\n\n' : '') + (item ? `${item.title}\n` : '') + (AI.outVal() || out); }); toast('Added to the checklist notes', true); } });
      res.foot = who();
      return res;
    } });
  }

  /* ------------------------------------------------------------ one checklist item → its subtasks */
  function itemSteps(n, i, howto = false) {
    const t = n.tasks[i]; if (!t) return;
    AI.run({ title: 'Generating subtasks…', phase: 'Planning', exec: async (io) => {
      const j = await AI.chatJSON(AI.msgs(`${howto ? P.howto : P.steps}\n\n${taskText(t.title, `One item of the checklist "${n.title}".`)}`), SCHEMA.steps, { onText: io.onText, signal: io.signal, maxTokens: 700, penalty: 0.4 });
      const list = steps(j);
      return { title: `Subtasks: ${t.title}`, html: listHtml(list), foot: who(), actions: [
        { label: 'Make it a card with these', run: () => {
          A.change(() => {
            // One undo step (taken by change) covers both the subtasks and the new card.
            t.sub = [...(t.sub || []), ...list.map((s) => ({ title: s.title, done: false }))];
            T()?.makeCard(n, n.tasks.indexOf(t), null, { undo: false });
          });
        } },
        { label: 'Add as subtasks', primary: true, run: () => { A.change(() => { t.sub = [...(t.sub || []), ...list.map((s) => ({ title: s.title, done: false }))]; n.h = Math.min(420, (+n.h || 200) + list.length * 22); }); toast(`${list.length} subtasks added`, true); } },
      ] };
    } });
  }
  function itemMenuItems(n, i) {
    return [
      { label: 'Generate subtasks (AI)', icon: 'sparkle', action: () => itemSteps(n, i) },
      { label: 'Task results (AI)…', icon: 'sparkle', action: () => results(n, n.tasks[i]) },
    ];
  }

  /* ------------------------------------------------------------ a goal → a new column */
  async function fromGoal(board) {
    if (!board || board.isGroup) { toast('Open a desk first'); return; }
    const goal = await promptText('New column from a goal', 'What do you want to achieve?', '', 'Plan it', 'e.g. Launch the bakery website by March');
    if (!goal || goal.trim().length < 3) return;
    AI.run({ title: 'Planning…', phase: 'Breaking the goal into tasks', exec: async (io) => {
      const j = await AI.chatJSON(AI.msgs(`${P.plan}\n\nThe goal: "${goal.trim()}"`), SCHEMA.plan, { onText: io.onText, signal: io.signal, maxTokens: 1000, penalty: 0.4 });
      const list = steps(j);
      const name = String(j.column || '').trim().slice(0, 40) || goal.trim().slice(0, 40);
      return { title: name, html: `<p class="sd-note">Goal: ${esc(goal.trim())}</p>${listHtml(list)}`, foot: who(), actions: [
        { label: 'Add as a new column', primary: true, run: () => {
          A.change(() => {
            K.ensureColumns(board);
            const id = K.addColumn(board, name, 'purple', null);
            addCards(board, id, list, null);
          });
          toast(`Column "${name}" added with ${list.length} cards`, true);
        } },
      ] };
    } });
  }

  /* ------------------------------------------------------------ more cards for a column */
  function moreCards(board, key) {
    const colId = key && !String(key).startsWith('tag:') ? key : null;
    const title = colId ? board.columns[colId]?.title : 'Inbox';
    const have = K.cardsIn(board, colId).map((n) => n.title).filter(Boolean);
    AI.run({ title: 'Suggesting cards…', phase: 'Planning', exec: async (io) => {
      const j = await AI.chatJSON(AI.msgs(`${P.more}\n\nList name: ${title}\nTasks already there:\n${have.map((t) => '- ' + t).join('\n') || '(none yet)'}`), SCHEMA.steps, { onText: io.onText, signal: io.signal, maxTokens: 900, penalty: 0.5 });
      const known = new Set(have.map((t) => t.toLowerCase()));
      const list = steps(j).filter((s) => !known.has(s.title.toLowerCase()));
      return { title: `More for ${title}`, html: listHtml(list), foot: who(), actions: [
        { label: `Add to ${title}`, primary: true, run: () => { A.change(() => { addCards(board, colId, list, null); }); toast(`${list.length} cards added`, true); } },
      ] };
    } });
  }

  /* ------------------------------------------------------------ the note's Plan… choices */
  AI.addPlanItems((n) => {
    if (['image', 'model3d', 'sketch', 'drawing'].includes(n.type)) return [];
    return [
      { label: 'Generate subtasks…', about: '2 to 7 concrete steps, as cards, a checklist card or checklist items.', icon: 'checklist', action: () => noteSteps(n, false) },
      { label: 'How-to guide…', about: 'The same, as a short list of actions.', icon: 'list', action: () => noteSteps(n, true) },
      { label: 'Task results…', about: 'A draft, examples or a template that does the task.', icon: 'zap', action: () => results(n) },
    ];
  });

  window.PaperDeskAITasks = { fromGoal, moreCards, itemMenuItems, noteSteps, results, itemSteps };
})();
