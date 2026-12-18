window.__ModuleLoader__.load({
  id: '@local/dsh-doczone',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const S = {
      wrap: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: '10px', padding: '16px 20px', boxSizing: 'border-box', color: 'var(--dsw-alias-label-primary)', fontSize: '13px', overflow: 'auto' },
      bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      btn: { padding: '5px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)' },
      card: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)', padding: '12px 14px' },
      proj: { border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)', overflow: 'hidden' },
      projHead: { display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '11px 14px', cursor: 'pointer' },
      name: { fontWeight: 600, fontSize: '14px' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '11.5px' },
      hint: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11.5px' },
      ok: { color: 'var(--dsw-alias-state-success-primary)' },
      bad: { color: 'var(--dsw-alias-state-error-primary)' },
      th: { textAlign: 'left', padding: '5px 8px', color: 'var(--dsw-alias-label-secondary)', fontWeight: 500, borderBottom: '1px solid var(--dsw-alias-border-l1)', fontSize: '12px', whiteSpace: 'nowrap' },
      td: { padding: '5px 8px', borderBottom: '1px solid var(--dsw-alias-border-l1)', verticalAlign: 'top', fontSize: '12px' },
      pill: (on) => ({
        display: 'inline-block', padding: '1px 6px', borderRadius: '4px', fontSize: '10.5px',
        border: '1px solid ' + (on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'),
        color: on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
        background: 'transparent',
      }),
    };

    const fmtBytes = (n) => {
      if (!n) return '0 B';
      if (n < 1024) return n + ' B';
      if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1048576).toFixed(2) + ' MB';
    };
    const fmtWhen = (ms) => {
      if (!ms) return '—';
      const d = new Date(ms);
      const p = (x) => String(x).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };
    const fmtTime = (ms) => {
      const d = new Date(ms);
      const p = (x) => String(x).padStart(2, '0');
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    };

    const openPath = (dir, file) => {
      const q = '/doczone/open?dir=' + encodeURIComponent(dir || '') + (file ? '&file=' + encodeURIComponent(file) : '');
      fetch(q).catch(() => {});
    };

    function Progress(props) {
      const filled = props.filled || 0;
      return h('div', { style: { display: 'flex', gap: '3px', marginTop: '5px' } },
        (props.outline || []).map((o) =>
          h('div', {
            key: o.name,
            title: o.name + (o.chars ? ' · ' + o.chars + ' 字符' : ' · 空'),
            style: {
              width: '22px', height: '3px', borderRadius: '2px',
              background: o.chars ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)',
            },
          }),
        ),
        h('span', { style: { ...S.hint, marginLeft: '6px' } }, filled + '/6'),
      );
    }

    function Project(props) {
      const p = props.p;
      const [open, setOpen] = React.useState(false);
      return h('div', { style: S.proj },
        h('div', { style: S.projHead, onClick: () => setOpen(!open) },
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: S.name }, p.project),
            p.summary ? h('div', { style: { ...S.hint, marginTop: '2px' } }, p.summary) : null,
            h(Progress, { filled: p.filled, outline: p.outline }),
          ),
          h('div', { style: { textAlign: 'right', whiteSpace: 'nowrap' } },
            h('div', { style: S.hint }, fmtBytes(p.bytes) + ' · ' + fmtWhen(p.mtime)),
            h('div', { style: { ...S.hint, ...S.mono, marginTop: '2px' } }, p.name),
          ),
          h('div', { style: { ...S.hint, width: '12px' } }, open ? '▾' : '▸'),
        ),
        open ? h('div', { style: { borderTop: '1px solid var(--dsw-alias-border-l1)', padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
            h('thead', null, h('tr', null, ['节', '状态', '首行'].map((t) => h('th', { key: t, style: S.th }, t)))),
            h('tbody', null, (p.outline || []).map((o) =>
              h('tr', { key: o.name },
                h('td', { style: S.td }, h('span', { style: S.pill(o.chars > 0) }, o.name)),
                h('td', { style: S.td }, o.chars ? o.chars + ' 字符' : h('span', { style: S.hint }, '空')),
                h('td', { style: { ...S.td, ...S.hint, maxWidth: '360px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, o.first || '—'),
              ),
            )),
          ),
          h('div', { style: { display: 'flex', gap: '8px' } },
            h('button', { style: S.btn, onClick: () => openPath(props.dir, p.file) }, '在资源管理器中显示'),
            h('button', { style: S.btn, onClick: () => openPath(props.dir, null) }, '打开文档文件夹'),
          ),
          h('div', { style: { ...S.hint, ...S.mono } }, p.file),
        ) : null,
      );
    }

    function DocsView(props) {
      const sessionId = props && props.sessionId;
      const [data, setData] = React.useState(null);
      const [err, setErr] = React.useState('');
      const [busy, setBusy] = React.useState(false);

      const load = React.useCallback(() => {
        setBusy(true);
        fetch('/doczone/state?session=' + encodeURIComponent(sessionId || ''))
          .then((r) =>
            r.json().then((body) => {
              if (!r.ok) throw new Error((body && body.error) || 'HTTP ' + r.status);
              return body;
            }).catch(() => {
              if (!r.ok) throw new Error('HTTP ' + r.status);
              return null;
            }),
          )
          .then((d) => { if (d) { setData(d); setErr(''); } })
          .catch((e) => setErr(String(e && e.message ? e.message : e)))
          .finally(() => setBusy(false));
      }, [sessionId]);

      React.useEffect(() => {
        load();
        const t = setInterval(load, 4000);
        return () => clearInterval(t);
      }, [load]);

      const list = (data && data.projects) || [];
      const log = (data && data.log) || [];

      return h('div', { style: S.wrap },
        h('div', { style: S.bar },
          h('div', { style: { fontWeight: 600, fontSize: '14px' } }, '项目文档'),
          h('span', { style: S.hint }, list.length ? `${list.length} 个项目` : '暂无'),
          h('div', { style: { flex: 1 } }),
          busy ? h('span', { style: S.hint }, '刷新中…') : null,
          data && data.docsDir ? h('button', { style: S.btn, onClick: () => openPath(data.docsDir, null) }, '打开文件夹') : null,
          h('button', { style: S.btn, onClick: load }, '刷新'),
        ),

        h('div', { style: { ...S.hint, ...S.mono } }, (data && data.docsDir) || '—'),
        err ? h('div', { style: { ...S.bad, fontSize: '12px' } }, '读取失败：' + err) : null,
        !data ? h('div', { style: S.hint }, '加载中…') : null,

        data && !list.length
          ? h('div', { style: S.card },
              h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, '这个工作区还没有项目文档'),
              h('div', { style: S.hint }, '让模型开新项目时会调用 doc_create 生成骨架；也可以直接对它说「给这个项目建文档」。'),
              h('div', { style: { ...S.hint, marginTop: '6px' } }, '每份文档固定 6 节：概览 / 架构 / 参数 / 约定 / 决策 / 待办，头部是索引。'),
            )
          : null,

        list.map((p) => h(Project, { key: p.file, p, dir: data.docsDir })),

        h('div', { style: S.card },
          h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, '工具调用日志'),
          h('div', { style: { ...S.hint, marginBottom: '8px' } }, '模型每次 doc_create / doc_read / doc_write / doc_list 的记录，最近 300 条。'),
          log.length
            ? h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
                h('thead', null, h('tr', null,
                  ['时间', '工具', '项目', '节', '结果'].map((t) => h('th', { key: t, style: S.th }, t)),
                )),
                h('tbody', null, log.slice().reverse().map((e, i) =>
                  h('tr', { key: i },
                    h('td', { style: { ...S.td, ...S.mono } }, fmtTime(e.t)),
                    h('td', { style: S.td }, e.tool),
                    h('td', { style: S.td }, e.project || '—'),
                    h('td', { style: S.td }, e.section || (e.mode === 'index' ? '索引' : e.mode === 'list' ? '清单' : '—')),
                    h('td', { style: S.td },
                      e.tool === 'doc_write'
                        ? h('span', { style: S.ok }, `${e.before || 0} → ${e.after || 0} 字符`)
                        : e.chars
                          ? e.chars + ' 字符'
                          : e.n !== undefined
                            ? e.n + ' 个'
                            : '—'),
                  ),
                )),
              )
            : h('div', { style: S.hint }, '还没有调用记录。'),
        ),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'doczone',
          order: 36,
          label: '文档',
        }, DocsView));
      },
    };
  },
});
