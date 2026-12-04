(() => {
  'use strict';

  const root = document.getElementById('behavior');
  const find = selector => root.querySelector(selector);
  const formats = {
    of: {
      hint: '选择中心区与角落区的停留时间列。焦虑/抑郁相关行为指数 =（角落时间 − 中心时间）÷（角落时间 + 中心时间）。原始比例范围为 −1 至 1。',
      fields: [
        ['center', '中心区时间 (s)', ['Center : time (s)', 'Center time', 'Centre : time (s)', 'Center_time_s', '中心时间'], true],
        ['corner', '角落区时间 (s)', ['Corner : time (s)', 'Corner time', 'Corner_time_s', '角落时间'], true],
        ['distance', '总路程 (m)', ['Distance (m)', 'Total distance (m)', 'Distance travelled (m)', '总路程 (m)']],
        ['speed', '平均速度 (m/s)', ['Mean speed (m/s)', 'Average speed (m/s)', '平均速度 (m/s)']],
        ['centerEntries', '中心区进入次数', ['Center : entries', 'Centre : entries', 'Center entries']],
        ['cornerEntries', '角落区进入次数', ['Corner : entries', 'Corner entries']]
      ],
      metrics: [
        ['index', '（角落 − 中心）/（角落 + 中心）'], ['center', '中心时间 (s)'], ['corner', '角落时间 (s)'],
        ['distance', '总路程 (m)'], ['speed', '平均速度 (m/s)'],
        ['centerEntries', '中心区进入次数'], ['cornerEntries', '角落区进入次数']
      ]
    },
    nor: {
      hint: '导入识别测试阶段的新旧物体探索时间。若新物体位置在动物间对调，请先按实际物体身份整理成「新物体」「旧物体」两列。',
      fields: [
        ['novel', '新物体探索时间 (s)', ['Novel object : time (s)', 'Novel : time (s)', 'Novel object exploration time (s)', 'Novel time (s)', '新物体探索时间'], true],
        ['familiar', '旧物体探索时间 (s)', ['Familiar object : time (s)', 'Familiar : time (s)', 'Familiar object exploration time (s)', 'Familiar time (s)', '旧物体探索时间'], true]
      ],
      metrics: [
        ['index', '辨别指数（新 − 旧）/（新 + 旧）'], ['preference', '新物体偏好 (%)'],
        ['total', '总探索时间 (s)'], ['novel', '新物体探索时间 (s)'], ['familiar', '旧物体探索时间 (s)']
      ]
    },
    y: {
      hint: '选择 ANY-maze 的 Visited zones 列。连续三个进臂中 A、B、C 各出现一次，计作一次交替。交替率 = 交替次数 ÷（总进臂次数 − 2）× 100%。',
      fields: [
        ['sequence', '进臂序列', ['Visited zones', 'Sequence', '进入臂顺序'], true],
        ['a', 'A 臂次数', ['A : entries', 'A entries']],
        ['b', 'B 臂次数', ['B : entries', 'B entries']],
        ['c', 'C 臂次数', ['C : entries', 'C entries']]
      ],
      metrics: [['index', '自发交替率 (%)'], ['total', '总进臂次数'], ['alternations', '交替次数'], ['sequence', '进臂序列']]
    }
  };
  const metadata = [
    ['animal', '动物编号', ['Animal', 'Animal ID', 'Mouse', 'Subject', '动物ID']],
    ['group', '分组', ['Treatment', 'Group', '分组']],
    ['stage', '阶段', ['Stage', 'Test stage', '阶段']],
    ['apparatus', '装置', ['Apparatus', '装置']]
  ];
  const resultsHead = [...metadata.map(([key, label]) => [key, label]), ['source', '原表记录'], ['flag', '核对提示']];
  const fileInput = find('#behaviorFile');
  const mappingPanel = find('#behaviorMapping');
  const mappingBody = find('#behaviorColumns');
  const status = find('#behaviorStatus');
  const resultPanel = find('#behaviorResults');
  const summary = find('#behaviorSummary');
  const preview = find('#behaviorPreview');
  const metric = find('#behaviorMetric');
  const prism = find('#behaviorPrism');
  let mode = 'of';
  let input;
  let output = [];
  let fileVersion = 0;
  const mappings = {};

  function element(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function parseRecords(text, delimiter) {
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"' && quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"' && (quoted || cell === '')) {
        quoted = !quoted;
      } else if (!quoted && (char === delimiter || char === '\r' || char === '\n')) {
        row.push(cell.trim());
        cell = '';
        if (char !== delimiter) {
          if (char === '\r' && text[i + 1] === '\n') i++;
          rows.push(row);
          row = [];
        }
      } else {
        cell += char;
      }
    }
    if (quoted) throw Error('表格里有未闭合的引号，请重新从 ANY-maze 导出。');
    row.push(cell.trim());
    rows.push(row);
    return rows.filter(record => record.some(Boolean));
  }

  function readSheet(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b || bytes[0] === 0xd0 && bytes[1] === 0xcf) {
      throw Error('请将结果表另存为 CSV 或制表符分隔的 TSV 后导入。');
    }
    let text;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
    else {
      try {
        text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
      } catch {
        text = new TextDecoder('gb18030').decode(bytes);
      }
    }
    const candidates = [',', '\t', ';'].map(delimiter => {
      try {
        const rows = parseRecords(text, delimiter);
        const width = rows[0]?.length ?? 0;
        const matching = rows.slice(1, 26).filter(row => row.length === width).length;
        return {rows, score: width > 1 ? matching * 1000 + width : 0};
      } catch {
        return {rows: [], score: 0};
      }
    });
    const {rows, score} = candidates.sort((a, b) => b.score - a.score)[0];
    if (!score || rows.length < 2) throw Error('未读取到结果表。请确认首行是列名，后面至少有一条数据。');
    const [headers, ...records] = rows;
    const invalid = records.findIndex(row => row.length !== headers.length);
    if (invalid >= 0) throw Error('第 ' + (invalid + 1) + ' 条数据的列数与表头不同，请检查导出格式。');
    return {headers, records};
  }

  const normalize = value => value.toLowerCase().replace(/[\s_:-]+/g, '');
  function fieldMapping() {
    find('#behaviorHint').textContent = formats[mode].hint;
    resultPanel.hidden = true;
    status.textContent = '';
    if (!input) return;
    const saved = mappings[mode] ??= {};
    mappingBody.replaceChildren();
    for (const [key, label, aliases, required] of [...metadata, ...formats[mode].fields]) {
      const name = element('label', label + (required ? ' *' : ''));
      const select = element('select');
      select.append(new Option('请选择', ''));
      input.headers.forEach((header, index) => select.append(new Option((header || '未命名列') + ' [' + (index + 1) + ']', index)));
      const matches = input.headers.flatMap((header, index) => aliases.some(alias => normalize(header) === normalize(alias)) ? [index] : []);
      select.value = saved[key] ?? (matches.length === 1 ? String(matches[0]) : '');
      saved[key] = select.value;
      select.addEventListener('change', () => {
        saved[key] = select.value;
        status.textContent = '';
        resultPanel.hidden = true;
      });
      name.append(select);
      mappingBody.append(name);
    }
    mappingPanel.hidden = false;
  }

  function parseSequence(raw) {
    const value = raw.toUpperCase().trim();
    if (!value) return [];
    if (/^[ABC]+$/.test(value)) return [...value];
    const tokens = value.split(/(?:\s*->\s*|\s*[→;,|>-]\s*|\s+)/).filter(Boolean);
    const arms = [];
    for (const token of tokens) {
      if (/^[ABC]$/.test(token)) arms.push(token);
      else if (!/^(CENT(?:ER|RE)|中心|中心区)$/.test(token)) return null;
    }
    return arms;
  }

  function analyze(row, columns, source) {
    const raw = key => columns[key] === '' || columns[key] === undefined ? '' : row[Number(columns[key])];
    const flags = [];
    const getNumber = (key, label) => {
      if (columns[key] === '' || columns[key] === undefined) return null;
      const value = raw(key);
      const number = Number(value);
      if (value && /^\+?(?:\d+[.,]?\d*|[.,]\d+)(?:e[+-]?\d+)?$/i.test(value)) {
        const decimal = value.includes(',') ? Number(value.replace(',', '.')) : number;
        if (Number.isFinite(decimal) && decimal >= 0) return decimal;
      }
      flags.push(label + '缺失或无效');
      return null;
    };
    const fields = formats[mode].fields;
    const rowResult = Object.fromEntries(metadata.map(([key]) => [key, raw(key)]));
    rowResult.source = source;
    if (mode !== 'y') {
      for (const [key, label] of fields) rowResult[key] = getNumber(key, label);
      const [first, second] = fields.map(([key]) => rowResult[key]);
      if (first !== null && second !== null) {
        const total = first + second;
        if (mode === 'nor') rowResult.total = total;
        if (Number.isFinite(total) && total > 0) {
          rowResult.index = (mode === 'of' ? second - first : first - second) / total;
          if (mode === 'nor') rowResult.preference = first / total * 100;
        } else {
          flags.push('时间之和为零或无效，无法计算指数');
        }
      }
    } else {
      const arms = parseSequence(raw('sequence'));
      rowResult.sequence = raw('sequence');
      if (arms === null) flags.push('序列含无法识别的区名，请核对 A/B/C');
      else {
        rowResult.total = arms.length;
        if (arms.length < 3) flags.push('有效进臂少于 3 次');
        else {
          let alternations = 0;
          for (let i = 2; i < arms.length; i++) {
            if (new Set(arms.slice(i - 2, i + 1)).size === 3) alternations++;
          }
          rowResult.alternations = alternations;
          rowResult.index = alternations / (arms.length - 2) * 100;
        }
        if (!arms.length) rowResult.total = null;
        const counts = fields.slice(1).map(([key, label]) => getNumber(key, label));
        if (counts.every(count => count !== null) && !counts.every((count, i) =>
          count === arms.filter(arm => arm === 'ABC'[i]).length)) {
          flags.push('序列与导出的各臂进臂次数不一致');
        }
      }
    }
    rowResult.flag = flags.join('；');
    return rowResult;
  }

  const columnsForOutput = () => [
    ...resultsHead.slice(0, -1), ...formats[mode].metrics.filter(([key]) => output.some(row => row[key] != null) || key === 'index'),
    resultsHead.at(-1)
  ];

  const display = value => typeof value === 'number' ? String(Number(value.toPrecision(7))) : value ?? '—';
  function showResults() {
    const columns = columnsForOutput();
    const table = element('table');
    const tr = element('tr');
    columns.forEach(([, label]) => tr.append(element('th', label)));
    const head = element('thead');
    head.append(tr);
    table.append(head);
    const body = element('tbody');
    for (const record of output.slice(0, 100)) {
      const row = element('tr');
      columns.forEach(([key]) => row.append(element('td', display(record[key]))));
      body.append(row);
    }
    table.append(body);
    preview.replaceChildren(table);
    const flagged = output.filter(row => row.flag).length;
    summary.textContent = '共 ' + output.length + ' 条记录，' + flagged + ' 条需核对。' +
      (output.length > 100 ? '预览前 100 条，导出含全表。' : '');
    metric.replaceChildren();
    columns.filter(([key]) => formats[mode].metrics.some(([candidate]) => candidate === key) &&
      output.some(row => typeof row[key] === 'number')).forEach(([key, label]) => metric.append(new Option(label, key)));
    metric.disabled = prism.disabled = !metric.options.length;
    resultPanel.hidden = false;
  }

  function quote(value) {
    if (value == null) return '';
    let text = String(value);
    if (typeof value !== 'number' && /^[\s\uFEFF]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }

  function download(rows, name) {
    const csv = '\uFEFF' + rows.map(row => row.map(quote).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
    const link = element('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  fileInput.addEventListener('change', async () => {
    const version = ++fileVersion;
    const [file] = fileInput.files;
    if (!file) return;
    fileInput.value = '';
    input = null;
    Object.keys(mappings).forEach(key => delete mappings[key]);
    mappingPanel.hidden = resultPanel.hidden = true;
    status.textContent = '正在读取表格…';
    try {
      const sheet = readSheet(await file.arrayBuffer());
      if (version !== fileVersion) return;
      input = sheet;
      find('#behaviorFileName').textContent = file.name + ' · ' + sheet.records.length + ' 条记录';
      fieldMapping();
    } catch (error) {
      if (version !== fileVersion) return;
      find('#behaviorFileName').textContent = '';
      status.textContent = error.message;
    }
  });

  root.querySelectorAll('[data-assay]').forEach(tab => tab.addEventListener('click', () => {
    mode = tab.dataset.assay;
    root.querySelectorAll('[data-assay]').forEach(other => other.setAttribute('aria-pressed', String(tab === other)));
    fieldMapping();
  }));

  find('#behaviorRun').addEventListener('click', () => {
    const columns = mappings[mode];
    const missing = formats[mode].fields.filter(([key,,, required]) => required && columns[key] === '');
    const used = Object.values(columns).filter(value => value !== '');
    if (missing.length || new Set(used).size !== used.length) {
      resultPanel.hidden = true;
      status.textContent = missing.length ? '请选择：' + missing.map(([, label]) => label).join('、') : '同一原始列只能对应一个字段，请检查列映射。';
      return;
    }
    status.textContent = '';
    output = input.records.map((row, i) => analyze(row, columns, i + 1));
    showResults();
  });

  find('#behaviorExport').addEventListener('click', () => {
    const columns = columnsForOutput();
    download([columns.map(([, label]) => label), ...output.map(row => columns.map(([key]) => row[key]))], 'anymaze-' + mode + '-results.csv');
  });

  prism.addEventListener('click', () => {
    const groups = new Map();
    const seen = new Set();
    for (const row of output) {
      const value = row[metric.value];
      if (typeof value !== 'number') continue;
      const key = row.group || '未分组';
      const label = row.stage ? key + ' / ' + row.stage : key;
      const identity = JSON.stringify([label, row.animal]);
      if (row.animal && seen.has(identity)) {
        status.textContent = '同组同阶段有动物重复记录，请先用单鼠结果表核对，再导出 Prism 列表。';
        return;
      }
      seen.add(identity);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(value);
    }
    const values = [...groups.values()];
    if (!values.length) return;
    status.textContent = '';
    const length = values.reduce((max, column) => Math.max(max, column.length), 0);
    const rows = Array.from({length}, (_, i) => values.map(column => column[i]));
    download([[...groups.keys()], ...rows], 'anymaze-' + mode + '-' + metric.value + '-prism.csv');
  });

  fieldMapping();
})();
