/**
 * dsh-doczone —— 项目文档区
 *
 * 布局（每个工作区一个目录，每个项目一个文件）：
 *   <root>\<workspace-slug>\<项目>.md
 *
 * 和 dsh-memzone 的分工：
 *   memzone 记「聊过什么、试过什么」——轨迹，逐轮自动追加。
 *   doczone 记「项目现在是什么样」——状态，模型按节手动维护。
 *
 * 核心约束（工具即规范）：
 *   1) 每份文档只有 6 个固定节：概览 / 架构 / 参数 / 约定 / 决策 / 待办。
 *      doc_create 生成骨架，doc_write 只能写这 6 个名字，不能加节、不能改名。
 *      节集合固定 ⇒ 索引表是静态的 ⇒ 索引永远不会和正文不一致。
 *   2) 文档头部就是索引（节名 + 用途 + 该不该读）。doc_read(project) 只返回头部，
 *      doc_read(project, section) 只返回那一节。不整篇读。
 *   3) 注入的是清单（项目名 + 一句话 + 待办首行），不是文档内容。
 *
 * 已实测成立的事实（来源 dsh-memzone，别推翻）：
 *   - agent/created 的 payload 是 {...payload, agent}，不是 agent 本身。
 *   - agent.inject(message) 只收一条完整 UserMessage。
 *   - session/event 在插件根 ctx 上能收到，签名 (session, event)。
 *   - webServer.register({kind:'exact', path, handler}) 返回 disposer，包在 effect 里。
 *
 * 自检日志：%TEMP%\dsh-doczone.log
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

export const name = 'dsh-doczone';
export const inject = ['systemPrompt'];

// 文档区根目录：默认 ~/.dsh/doczones，可用 DSH_DOCZONE_ROOT 覆盖。
const ROOT = process.env.DSH_DOCZONE_ROOT || path.join(os.homedir(), '.dsh', 'doczones');
const LOG = path.join(os.tmpdir(), 'dsh-doczone.log');
const MAX_INDEX_CHARS = 6000; // 注入清单上限，按项目数增长，超了只列名字
const MAX_READ_CHARS = 12000; // 单次 doc_read 上限，防止一节写爆上下文
const UI_LOG_MAX = 300;

// 元数据行必须第一行，用于回读项目名（文件名 slug 可能被清洗过）。
const META_RE = /^<!-- doczone:1 project="([^"]*)" created="([^"]*)" -->/m;

// 固定节。顺序即索引顺序。模型不能新增或改名——这是"规范"，不是建议。
const SECTIONS = ['概览', '架构', '参数', '约定', '决策', '待办'];

// 节边界只认这 7 个名字（含索引）。正文里 `## 目标`、`## 模块划分` 这类子标题
// 是节内内容，绝不能被当成节——否则 readSection 会在一行之后就截断，
// 面板显示"0/6 节"而文件其实有十几 KB。实测踩过。
const SEC_RE = new RegExp(`^## (索引|${SECTIONS.join('|')})[ \\t]*$`, 'gm');

const SEC_DESC = {
  概览: '项目目标、技术栈、目录结构',
  架构: '模块职责、数据流、关键文件与入口',
  参数: '全部可调数值及其位置（文件:行）',
  约定: '命名、编码规范、构建与运行命令',
  决策: '已否决方案与理由（防止重犯）',
  待办: '未完成项、已知问题',
};

const SEC_WHEN = {
  概览: '接手项目必读',
  架构: '改代码前',
  参数: '改数值前',
  约定: '每次写代码',
  决策: '想换方案时',
  待办: '每轮开始',
};

function log(line) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`, 'utf8');
  } catch {
    /* 日志失败不影响主流程 */
  }
}

/* ---------- 路径与身份 ---------- */

// 工作区目录名：和 memzone 用同一套 slug，方便人对账。
function slugFor(cwd) {
  const s = String(cwd || '')
    .replace(/:/g, '')
    .replace(/[\\/]+/g, '-')
    .replace(/-+$/, '');
  return `--${s}--`;
}

// 项目名 → 文件名。中文保留（Windows/mac 都能存），只清洗路径非法字符。
function fileSlug(project) {
  const s = String(project || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
    .slice(0, 60);
  return s || 'project';
}

function docsDirOf(cwd) {
  return path.join(ROOT, slugFor(cwd));
}

function agentOf(event) {
  if (!event) return null;
  if (event.session || typeof event.inject === 'function') return event;
  return event.agent || null;
}

function sessionOf(agent) {
  return (agent && agent.session) || null;
}

function cwdOf(agent) {
  const s = sessionOf(agent);
  return (s && (s.cwd || (s.header && s.header.cwd))) || (agent && agent.cwd) || process.cwd();
}

function sessionIdOf(agent) {
  const s = sessionOf(agent);
  return (s && (s.id || s.sessionId)) || (agent && (agent.sessionId || agent.id)) || null;
}

/* ---------- 文档解析 ---------- */

// 切出每个 `## 节名` 的范围。只认 SECTIONS + 索引，其余 `## xxx` 是节内子标题。
function sectionSpans(text) {
  const out = [...text.matchAll(SEC_RE)].map((m) => ({
    name: m[1],
    start: m.index,
    headEnd: m.index + m[0].length,
  }));
  for (let i = 0; i < out.length; i++) {
    out[i].end = i + 1 < out.length ? out[i + 1].start : text.length;
  }
  return out;
}

function readSection(text, secName) {
  const t = sectionSpans(text).find((s) => s.name === secName);
  if (!t) return null;
  return text
    .slice(t.headEnd, t.end)
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
}

// 头部索引 = 元数据行 + `# 项目名` + 一句话 + `## 索引` 表。
function readHeadIndex(text) {
  const spans = sectionSpans(text);
  const head = spans.length ? text.slice(0, spans[0].start) : text;
  const idx = spans.find((s) => s.name === '索引');
  const body = head + (idx ? `\n${text.slice(idx.start, idx.end)}` : '');
  return body.replace(/\n{3,}/g, '\n\n').trim();
}

function replaceSection(text, secName, body) {
  const t = sectionSpans(text).find((s) => s.name === secName);
  if (!t) return null;
  const tail = text.slice(t.end);
  const head = text.slice(0, t.headEnd);
  const mid = body.trim() ? `\n\n${body.trim()}\n` : '\n';
  return head + mid + (tail ? `\n${tail}` : '\n');
}

/* ---------- 建文档 ---------- */

function renderDoc(project, summary, stack, created) {
  const lines = [];
  lines.push(`<!-- doczone:1 project="${project}" created="${created}" -->`);
  lines.push('');
  lines.push(`# ${project}`);
  lines.push('');
  lines.push(`> ${summary || '（一句话说明这个项目）'}`);
  if (stack) {
    lines.push('');
    lines.push(`技术栈：${stack}`);
  }
  lines.push('');
  lines.push('## 索引');
  lines.push('');
  lines.push('| 节 | 内容 | 什么时候读 |');
  lines.push('|---|---|---|');
  for (const s of SECTIONS) lines.push(`| ${s} | ${SEC_DESC[s]} | ${SEC_WHEN[s]} |`);
  lines.push('');
  lines.push('> 读法：`doc_read(project)` 拿这张表，再 `doc_read(project, section)` 只取需要的那一节。');
  for (const s of SECTIONS) {
    lines.push('');
    lines.push(`## ${s}`);
    lines.push('');
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

/* ---------- 项目清单 ---------- */

function listFiles(dir) {
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith('.md') && !f.startsWith('_') && !f.endsWith('.tmp'))
      .map((f) => path.join(dir, f))
      .filter((f) => {
        try {
          return fs.statSync(f).isFile();
        } catch {
          return false;
        }
      });
  } catch {
    return [];
  }
}

function projectMeta(file) {
  try {
    const txt = fs.readFileSync(file, 'utf8');
    const st = fs.statSync(file);
    const m = txt.match(META_RE);
    const project = m ? m[1] : path.basename(file, '.md');
    const spans = sectionSpans(txt);
    const outline = SECTIONS.map((s) => {
      const t = spans.find((x) => x.name === s);
      const body = t ? readSection(txt, s) || '' : '';
      const first = body.split('\n').map((l) => l.trim()).find((l) => l) || '';
      return { name: s, chars: body.length, first: first.slice(0, 90) };
    });
    const summary = (txt.match(/^> (.+)$/m) || [])[1] || '';
    const todo = (outline.find((o) => o.name === '待办') || {}).first || '';
    return {
      project,
      file,
      bytes: st.size,
      mtime: st.mtimeMs,
      summary: summary.slice(0, 100),
      todo: todo.slice(0, 80),
      outline,
      filled: outline.filter((o) => o.chars > 0).length,
    };
  } catch (error) {
    log(`meta failed ${file}: ${error && error.message}`);
    return null;
  }
}

function listProjects(dir) {
  return listFiles(dir)
    .map(projectMeta)
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime);
}

// 项目名匹配：元数据精确 → 文件名 → 包含。模型大小写记错、写简称都能找到。
function findProject(dir, wanted) {
  const want = String(wanted || '').trim().toLowerCase();
  if (!want) return null;
  const all = listProjects(dir);
  const exact = all.find((p) => p.project.toLowerCase() === want);
  if (exact) return exact;
  const bySlug = all.find((p) => path.basename(p.file, '.md').toLowerCase() === want);
  if (bySlug) return bySlug;
  return all.find((p) => p.project.toLowerCase().includes(want) || want.includes(p.project.toLowerCase())) || null;
}

/* ---------- 注入 ---------- */

function buildRulesText() {
  return [
    '本机启用了项目文档区（dsh-doczone）。代码改了什么，文档里就要对应改——文档是唯一的项目状态来源。',
    '- 新项目：先 `doc_create` 建文档，再写代码。',
    '- 每次改代码：同一次回复里用 `doc_write` 更新受影响的节，不要攒到以后。',
    '- 判断影响面：改了结构→架构；改了数值→参数；改了命名/命令→约定；否决了方案→决策；剩活→待办。',
    '- 读文档：`doc_read(project)` 先拿索引，再 `doc_read(project, section)` 只读那一节，不要整篇读。',
  ].join('\n');
}

function buildCatalogText(dir, list) {
  const parts = ['## 项目文档', ''];
  parts.push(`本工作区文档目录：\`${dir}\``);
  parts.push('一个项目一个文件，每份 6 个固定节。工具：`doc_list` / `doc_create` / `doc_read` / `doc_write`。');
  parts.push('');
  if (!list.length) {
    parts.push('本工作区还没有项目文档。开新项目时先 `doc_create`。');
    return parts.join('\n');
  }
  parts.push(`### 本工作区项目（${list.length}）`);
  let used = 0;
  for (const p of list) {
    const line = `- **${p.project}** — ${p.summary || '（无说明）'}｜${p.filled}/6 节｜${(p.bytes / 1024).toFixed(1)} KB${
      p.todo ? `｜待办：${p.todo}` : '｜待办：—'
    }`;
    used += line.length;
    if (used > MAX_INDEX_CHARS) {
      parts.push(`- …另有 ${list.length - parts.filter((x) => x.startsWith('- ')).length} 个（用 doc_list 看全部）`);
      break;
    }
    parts.push(line);
  }
  return parts.join('\n');
}

/* ---------- 状态与路由 ---------- */

const zones = new Map(); // sid -> { dir, cwd }
const uiLog = [];

// Host 服务句柄。面板请求只带 sessionId，必须靠 agents 反查 Session 才能拿到 cwd——
// 否则进程 cwd（用户主目录）会被当成工作区，面板指向一个空目录。
let agentsSvc = null;
let wdSvc = null;

function cwdOfSession(sessionId) {
  if (!sessionId) return '';
  const z = zones.get(sessionId);
  if (z && z.cwd) return z.cwd;
  if (!agentsSvc) return '';
  try {
    const ag = agentsSvc.get(sessionId);
    const s = ag && ag.session;
    if (!s) return '';
    if (wdSvc) {
      const d = wdSvc.get(s);
      if (d) return d;
    }
    return s.cwd || (s.header && s.header.cwd) || '';
  } catch (error) {
    log(`cwdOfSession failed ${sessionId}: ${error && error.message}`);
    return '';
  }
}

function recordUi(entry) {
  uiLog.push({ t: Date.now(), ...entry });
  if (uiLog.length > UI_LOG_MAX) uiLog.splice(0, uiLog.length - UI_LOG_MAX);
}

function stateSnapshot(sessionId, explicitCwd) {
  const cwd = explicitCwd || cwdOfSession(sessionId) || process.cwd();
  const dir = docsDirOf(cwd);
  const projects = listProjects(dir);
  return {
    docsDir: dir,
    workspace: cwd,
    projects: projects.map((p) => ({
      project: p.project,
      file: p.file,
      name: path.basename(p.file),
      bytes: p.bytes,
      mtime: p.mtime,
      summary: p.summary,
      filled: p.filled,
      outline: p.outline,
    })),
    log: uiLog.slice(-120),
  };
}

const json = (res, code, value) => {
  const body = JSON.stringify(value);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
};

// 打开文件夹：给了 file 就尽量选中它（Windows 支持 /select）。
function openPath(dir, file) {
  try {
    const isWin = process.platform === 'win32';
    const target = file && fs.existsSync(file) ? file : dir;
    if (!target || !fs.existsSync(target)) return { ok: false, error: 'path not found' };
    const cmd = isWin ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = isWin && file ? [`/select,${target}`] : [target];
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error) };
  }
}

/* ---------- 工具 ---------- */

const OUT_SCHEMA = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, text: { type: 'string' } },
  required: ['ok', 'text'],
};

const renderText = (_args, value) => [{ type: 'text', text: String(value && value.text ? value.text : '') }];

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}\n…（已截断 ${s.length - n} 字符）` : s);

function registerDocTools(agentCtx, sid, dir) {
  const tools = agentCtx && agentCtx.tools;
  if (!tools || typeof tools.register !== 'function') {
    log(`tools unavailable sid=${sid}`);
    return;
  }

  // ---- doc_create ----
  tools.register({
    name: 'doc_create',
    description:
      '为一个新项目创建文档。会生成 6 个固定节的骨架（概览/架构/参数/约定/决策/待办）和一个头部索引。' +
      '一个工作区内每个项目一个文件。开了新项目、或者要给已有项目补文档时先调它。' +
      '项目名一旦确定就不要改——它是文件身份，也是之后的查找键。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目名，如 "SpaceClash"；中文可以，不要带 / \\ : * ? 等路径字符' },
        summary: { type: 'string', description: '一句话说明这个项目是什么（会写在头部，注入时也会用它）' },
        stack: { type: 'string', description: '技术栈，如 "Unity 6 + URP"' },
      },
      required: ['project'],
    },
    output: { schema: OUT_SCHEMA, render: renderText },
    execute: async (args) => {
      try {
        const project = String((args && args.project) || '').trim();
        if (!project) return { ok: false, text: 'project 为空' };
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${fileSlug(project)}.md`);
        if (fs.existsSync(file)) {
          const meta = projectMeta(file);
          return {
            ok: false,
            text: `项目「${meta ? meta.project : project}」的文档已存在：${file}\n（${(meta ? meta.bytes / 1024 : 0).toFixed(
              1
            )} KB，已填 ${meta ? meta.filled : 0}/6 节）\n用 doc_write 更新，或 doc_read 先看现状。不要重复创建。`,
          };
        }
        const text = renderDoc(project, String((args && args.summary) || ''), String((args && args.stack) || ''), new Date().toISOString().slice(0, 10));
        fs.writeFileSync(file, text, 'utf8');
        recordUi({ tool: 'doc_create', sid, project, file });
        log(`create ${project} -> ${file} chars=${text.length}`);
        return {
          ok: true,
          text: [
            `已创建：${file}`,
            '',
            '骨架（6 个固定节，不能增删改名）：',
            ...SECTIONS.map((s) => `- ## ${s} — ${SEC_DESC[s]}`),
            '',
            '接下来：写代码的同时用 doc_write 填节。先填「概览」和「架构」，这两节决定后面的代码怎么放。',
          ].join('\n'),
        };
      } catch (error) {
        return { ok: false, text: `创建失败：${error && error.message ? error.message : String(error)}` };
      }
    },
  });

  // ---- doc_read ----
  tools.register({
    name: 'doc_read',
    description:
      '读项目文档。省略 project 时只返回本工作区所有项目的清单。' +
      '给了 project 但没给 section，只返回头部索引（6 个节名 + 各节首行），不返回正文。' +
      '给了 section，只返回那一节。要改某节之前先读它。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目名；省略则列出全部项目' },
        section: { type: 'string', enum: SECTIONS, description: '节名；省略则只返回索引' },
      },
      required: [],
    },
    output: { schema: OUT_SCHEMA, render: renderText },
    execute: async (args) => {
      try {
        const wantProject = String((args && args.project) || '').trim();
        const wantSection = String((args && args.section) || '').trim();
        const list = listProjects(dir);
        const t0 = Date.now();

        if (!wantProject) {
          recordUi({ tool: 'doc_read', sid, project: '', mode: 'list', n: list.length, ms: Date.now() - t0 });
          if (!list.length) return { ok: true, text: `本工作区（${dir}）还没有任何项目文档。要开项目先 doc_create。` };
          const lines = [`本工作区项目（${list.length}）：`, ''];
          for (const p of list) {
            lines.push(`**${p.project}** — ${p.summary || '（无说明）'}`);
            lines.push(`  ${p.filled}/6 节 · ${(p.bytes / 1024).toFixed(1)} KB · ${p.file}`);
          }
          lines.push('', '看某一节：doc_read(project, section)。');
          return { ok: true, text: lines.join('\n') };
        }

        const p = findProject(dir, wantProject);
        if (!p) {
          return {
            ok: false,
            text: `本工作区没有匹配「${wantProject}」的文档。现有：${list.map((x) => x.project).join(' / ') || '（无）'}。要开新项目用 doc_create。`,
          };
        }
        const text = fs.readFileSync(p.file, 'utf8');

        if (!wantSection) {
          const head = readHeadIndex(text);
          recordUi({ tool: 'doc_read', sid, project: p.project, mode: 'index', chars: head.length, ms: Date.now() - t0 });
          return { ok: true, text: `${head}\n\n---\n读取某节：doc_read(project:"${p.project}", section:"架构")` };
        }

        if (!SECTIONS.includes(wantSection)) {
          return { ok: false, text: `没有「${wantSection}」这一节。可用：${SECTIONS.join(' / ')}` };
        }
        const body = readSection(text, wantSection);
        if (body === null) return { ok: false, text: `文档结构损坏：找不到 ## ${wantSection}（${p.file}）` };
        recordUi({
          tool: 'doc_read',
          sid,
          project: p.project,
          mode: 'section',
          section: wantSection,
          chars: body.length,
          ms: Date.now() - t0,
        });
        if (!body) return { ok: true, text: `## ${wantSection}\n\n（空节。用 doc_write 填它。）` };
        return { ok: true, text: `## ${wantSection}（${p.project}）\n\n${clip(body, MAX_READ_CHARS)}` };
      } catch (error) {
        return { ok: false, text: `读取失败：${error && error.message ? error.message : String(error)}` };
      }
    },
  });

  // ---- doc_write ----
  tools.register({
    name: 'doc_write',
    description:
      '改写某个项目文档的某一节。只动这一节，其它节字节不变。' +
      'mode=replace（默认）整节替换，mode=append 追加到该节末尾。' +
      '写之前先 doc_read 那一节，别覆盖别人已经写好的内容。',
    parameters: {
      type: 'object',
      properties: {
        project: { type: 'string', description: '项目名' },
        section: { type: 'string', enum: SECTIONS, description: '节名（6 个固定节之一）' },
        content: { type: 'string', description: '这一节的新内容（Markdown 正文，不要带 ## 标题行）' },
        mode: { type: 'string', enum: ['replace', 'append'], description: 'replace=整节替换（默认）；append=追加到节末' },
      },
      required: ['project', 'section', 'content'],
    },
    output: { schema: OUT_SCHEMA, render: renderText },
    execute: async (args) => {
      try {
        const wantProject = String((args && args.project) || '').trim();
        const secName = String((args && args.section) || '').trim();
        const content = String((args && args.content) || '');
        const mode = args && args.mode === 'append' ? 'append' : 'replace';
        if (!wantProject) return { ok: false, text: 'project 为空' };
        if (!SECTIONS.includes(secName)) {
          return { ok: false, text: `没有「${secName}」这一节。只能用：${SECTIONS.join(' / ')}。项目文档的节是固定的，不要自创。` };
        }
        const p = findProject(dir, wantProject);
        if (!p) return { ok: false, text: `找不到项目「${wantProject}」。先用 doc_list 看现有项目，或用 doc_create 新建。` };

        const text = fs.readFileSync(p.file, 'utf8');
        const before = readSection(text, secName) || '';
        const next = mode === 'append' && before.trim() ? `${before.trim()}\n\n${content.trim()}` : content.trim();
        const updated = replaceSection(text, secName, next);
        if (updated === null) return { ok: false, text: `文档结构损坏：找不到 ## ${secName}（${p.file}）` };

        const tmp = `${p.file}.tmp`;
        fs.writeFileSync(tmp, updated, 'utf8');
        fs.renameSync(tmp, p.file);

        recordUi({
          tool: 'doc_write',
          sid,
          project: p.project,
          section: secName,
          mode,
          before: before.length,
          after: next.length,
        });
        log(`write ${p.project}/${secName} ${before.length}->${next.length} (${mode})`);
        return {
          ok: true,
          text: `已更新 ${p.project} / ${secName}（${before.length} → ${next.length} 字符，${mode}）。\n文件：${p.file}`,
        };
      } catch (error) {
        return { ok: false, text: `写入失败：${error && error.message ? error.message : String(error)}` };
      }
    },
  });

  // ---- doc_list ----
  tools.register({
    name: 'doc_list',
    description:
      '列出本工作区所有项目文档：项目名、一句话说明、已填几节、大小、路径。' +
      '不确定该读哪个项目时先调它。省略参数即可。',
    parameters: { type: 'object', properties: {}, required: [] },
    output: { schema: OUT_SCHEMA, render: renderText },
    execute: async () => {
      try {
        const list = listProjects(dir);
        recordUi({ tool: 'doc_list', sid, n: list.length });
        if (!list.length) return { ok: true, text: `本工作区（${dir}）还没有项目文档。` };
        const lines = [`本工作区项目文档（${list.length}）· ${dir}`, ''];
        for (const p of list) {
          lines.push(`- **${p.project}** ${p.summary ? '— ' + p.summary : ''}`);
          lines.push(
            `  ${p.filled}/6 节 · ${(p.bytes / 1024).toFixed(1)} KB · 更新 ${new Date(p.mtime).toISOString().slice(0, 16).replace('T', ' ')}`
          );
          const empty = p.outline.filter((o) => !o.chars).map((o) => o.name);
          if (empty.length) lines.push(`  空节：${empty.join(' / ')}`);
        }
        return { ok: true, text: lines.join('\n') };
      } catch (error) {
        return { ok: false, text: `列举失败：${error && error.message ? error.message : String(error)}` };
      }
    },
  });

  log(`tools registered sid=${sid} dir=${dir}`);
}

/* ---------- 插件入口 ---------- */

export function apply(ctx) {
  log(`apply start root=${ROOT}`);

  // 面板靠 Session 反查 cwd；这两个服务在插件装配完成后才可用，先挂住句柄。
  ctx.inject(['agents', 'workingDirectory'], (child) => {
    agentsSvc = child.agents;
    wdSvc = child.workingDirectory;
    log('services bound: agents + workingDirectory');
  });

  // 规则短、静态、全局——不进对话历史，每个 agent 都看得到。
  ctx.systemPrompt.section({
    name: 'doczone-rules',
    order: 1001,
    text: buildRulesText,
  });

  ctx.on('agent/created', (event) => {
    try {
      const agent = agentOf(event);
      if (!agent) {
        log('skip: no agent on payload');
        return;
      }
      const sid = sessionIdOf(agent);
      const cwd = cwdOf(agent);
      const dir = docsDirOf(cwd);
      zones.set(sid || `anon-${zones.size}`, { dir, cwd });

      const list = listProjects(dir);
      const text = buildCatalogText(dir, list);
      agent.inject({
        id: `doczone-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'doczone', form: 'catalog' },
      });
      registerDocTools(agent.ctx, sid, dir);
      log(`injected sid=${sid || '?'} dir=${dir} projects=${list.length} chars=${text.length}`);
    } catch (error) {
      log(`inject failed: ${error && error.message ? error.message : String(error)}`);
    }
  });

  // ---- Web UI 数据接口 ----
  ctx.inject(['webServer'], (child) => {
    child.effect(() => {
      const d1 = child.webServer.register({
        kind: 'exact',
        path: '/doczone/state',
        handler: (req, res) => {
          try {
            const url = new URL(req.url || '/', 'http://localhost');
            json(res, 200, stateSnapshot(url.searchParams.get('session') || '', url.searchParams.get('cwd') || ''));
          } catch (error) {
            json(res, 500, { error: error && error.message ? error.message : String(error) });
          }
        },
      });
      const d2 = child.webServer.register({
        kind: 'exact',
        path: '/doczone/open',
        handler: (req, res) => {
          try {
            const url = new URL(req.url || '/', 'http://localhost');
            const dir = url.searchParams.get('dir') || '';
            const file = url.searchParams.get('file') || '';
            json(res, 200, openPath(dir, file));
          } catch (error) {
            json(res, 500, { ok: false, error: error && error.message ? error.message : String(error) });
          }
        },
      });
      const d3 = child.webServer.register({
        kind: 'exact',
        path: '/doczone/read',
        handler: (req, res) => {
          try {
            const url = new URL(req.url || '/', 'http://localhost');
            const dir = url.searchParams.get('dir') || '';
            const project = url.searchParams.get('project') || '';
            const p = findProject(dir, project);
            if (!p) {
              json(res, 404, { ok: false, error: 'project not found' });
              return;
            }
            const text = fs.readFileSync(p.file, 'utf8');
            json(res, 200, { ok: true, project: p.project, file: p.file, text: clip(text, 200000) });
          } catch (error) {
            json(res, 500, { ok: false, error: error && error.message ? error.message : String(error) });
          }
        },
      });
      log('web routes registered: /doczone/state /doczone/open /doczone/read');
      return () => {
        d1();
        d2();
        d3();
      };
    });
  });
}
