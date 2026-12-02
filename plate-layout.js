(() => {
    'use strict';

    const byId = id => document.getElementById(id);
    const rows = [...'ABCDEFGH'];
    const columns = Array.from({ length: 12 }, (_, index) => index + 1);
    const wellIds = rows.flatMap(row => columns.map(column => row + column));
    const defaultTitle = '96 孔板布孔图';
    const palette = ['#a9c8ef', '#bce3cf', '#f6d8a9', '#d7c7ee', '#ecc6dd', '#bce3e9', '#f3c5b8', '#edb8c3'];
    const shell = '#f2f0f7';
    const line = '#d1cadc';
    const empty = '#fdfcff';
    const ink = '#302d40';
    const muted = '#615771';
    const automaticOutline = '#9f93b2';

    const titleInput = byId('plateTitle');
    const regionName = byId('plateRegionName');
    const regionLegend = byId('plateRegionLegend');
    const grid = byId('plateGrid');
    const rangeToggle = byId('plateRangeMode');
    const rangeControls = byId('plateRangeControls');
    const groupList = byId('plateGroups');
    const note = byId('plateNote');
    const status = byId('plateStatus');
    const fileInput = byId('plateFile');
    const wellButtons = new Map();

    const blankWell = () => ({ groupId: null, note: '', region: '' });
    const blankPlate = () => Object.fromEntries(wellIds.map(id => [id, blankWell()]));
    let groups = new Map();
    let plateData = blankPlate();
    let activeGroup = null;
    let activeWell = null;
    let range = null;
    let awaitingCorner = false;
    let drag = null;
    let nextGroupId = 1;

    function textColor(hex) {
        if (!hex) return ink;
        const [red, green, blue] = hex.slice(1).match(/../g).map(channel => {
            const value = parseInt(channel, 16) / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        return luminance > 0.179 ? '#191623' : '#fff';
    }

    function appendLabel(value) {
        const label = document.createElement('span');
        label.textContent = value;
        label.setAttribute('aria-hidden', 'true');
        grid.append(label);
    }

    appendLabel('');
    columns.forEach(column => appendLabel(column));
    for (const row of rows) {
        appendLabel(row);
        for (const column of columns) {
            const id = row + column;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plate-well';
            button.textContent = id;
            button.dataset.well = id;
            button.addEventListener('click', event => {
                if (!rangeControls.hidden) {
                    if (event.detail === 0) selectCorner(id);
                    return;
                }
                activeWell = id;
                if (activeGroup) plateData[id].groupId = activeGroup;
                updateWells();
            });
            wellButtons.set(id, button);
            const cell = document.createElement('div');
            cell.className = 'plate-cell';
            cell.append(button);
            grid.append(cell);
        }
    }

    function readTitle() {
        return titleInput.value.trim() || defaultTitle;
    }

    function updateTitle() {
        byId('platePreviewTitle').textContent = readTitle();
    }

    function regionColor(name) {
        let hue = 0;
        for (const character of name) hue = (hue * 31 + character.codePointAt(0)) % 360;
        return `hsl(${hue} 52% 38%)`;
    }

    function regionKey(well) {
        if (well?.region) return `named:${well.region}`;
        return well?.groupId ? `group:${well.groupId}` : null;
    }

    function regionEdges(id) {
        const well = plateData[id];
        const key = regionKey(well);
        if (!key) return [];
        const row = rows.indexOf(id[0]);
        const column = Number(id.slice(1));
        const neighbors = {
            top: rows[row - 1] + String(column),
            right: id[0] + (column + 1),
            bottom: rows[row + 1] + String(column),
            left: id[0] + (column - 1)
        };
        return Object.keys(neighbors).filter(side => regionKey(plateData[neighbors[side]]) !== key);
    }

    function namedRegions() {
        const counts = new Map();
        for (const { region } of Object.values(plateData)) {
            if (region) counts.set(region, (counts.get(region) ?? 0) + 1);
        }
        return counts;
    }

    function updateRegionLegend() {
        const regions = namedRegions();
        regionLegend.replaceChildren();
        regionLegend.hidden = !regions.size;
        for (const [name, count] of regions) {
            const item = document.createElement('li');
            const swatch = document.createElement('span');
            swatch.className = 'plate-region-swatch';
            swatch.style.setProperty('--region-color', regionColor(name));
            swatch.setAttribute('aria-hidden', 'true');
            item.append(swatch, `${name} · ${count} 孔`);
            regionLegend.append(item);
        }
    }

    function updateGroupSelection() {
        for (const button of groupList.querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button.dataset.group === activeGroup));
        }
        byId('plateInspect').setAttribute('aria-pressed', String(!activeGroup));
        byId('plateDeleteGroup').disabled = !activeGroup;
        updateActions();
    }

    function renderGroups() {
        groupList.replaceChildren();
        for (const group of groups.values()) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plate-chip';
            button.dataset.group = group.id;

            const swatch = document.createElement('span');
            swatch.className = 'plate-swatch';
            swatch.setAttribute('aria-hidden', 'true');
            swatch.style.background = group.color;
            button.append(swatch, group.name);
            button.addEventListener('click', () => {
                activeGroup = group.id;
                updateGroupSelection();
            });
            groupList.append(button);
        }
        updateGroupSelection();
    }

    function rectangle(start, end) {
        const firstRow = Math.min(rows.indexOf(start[0]), rows.indexOf(end[0]));
        const lastRow = Math.max(rows.indexOf(start[0]), rows.indexOf(end[0]));
        const firstColumn = Math.min(Number(start.slice(1)), Number(end.slice(1)));
        const lastColumn = Math.max(Number(start.slice(1)), Number(end.slice(1)));
        const first = rows[firstRow] + firstColumn;
        const last = rows[lastRow] + lastColumn;
        const ids = rows.slice(firstRow, lastRow + 1)
            .flatMap(row => columns.slice(firstColumn - 1, lastColumn).map(column => row + column));
        return { start, first, last, ids };
    }

    function selectCorner(id) {
        range = awaitingCorner ? rectangle(range.start, id) : rectangle(id, id);
        awaitingCorner = !awaitingCorner;
        updateWells();
    }

    function cancelRange() {
        range = null;
        awaitingCorner = false;
        drag = null;
        updateWells();
    }

    rangeToggle.addEventListener('click', () => {
        const enabled = rangeControls.hidden;
        rangeToggle.setAttribute('aria-pressed', String(enabled));
        rangeControls.hidden = !enabled;
        grid.classList.toggle('range-mode', enabled);
        byId('plateSingleTools').hidden = enabled;
        byId('plateSingleDetail').hidden = enabled;
        cancelRange();
    });

    grid.addEventListener('pointerdown', event => {
        const start = event.target.closest('[data-well]')?.dataset.well;
        if (rangeControls.hidden || !start || !event.isPrimary || event.button !== 0) return;
        grid.setPointerCapture(event.pointerId);
        drag = { pointerId: event.pointerId, start, end: start, preview: null };
    });

    grid.addEventListener('pointermove', event => {
        if (drag?.pointerId !== event.pointerId) return;
        const end = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-well]')?.dataset.well;
        if (!end || end === drag.end) return;
        drag.end = end;
        drag.preview = rectangle(drag.start, end);
        updateWells();
    });

    grid.addEventListener('pointerup', event => {
        if (drag?.pointerId !== event.pointerId) return;
        const { start, preview } = drag;
        drag = null;
        if (!preview) {
            selectCorner(start);
            return;
        }
        range = preview;
        awaitingCorner = false;
        updateWells();
    });

    grid.addEventListener('lostpointercapture', event => {
        if (drag?.pointerId !== event.pointerId) return;
        drag = null;
        updateWells();
    });

    byId('plateCancelRange').addEventListener('click', () => {
        cancelRange();
        rangeToggle.focus();
    });

    byId('plate').addEventListener('keydown', event => {
        if (event.key === 'Escape' && !rangeControls.hidden && (range || drag)) {
            cancelRange();
        }
    });

    byId('plateFillRange').addEventListener('click', () => fillWells(range.ids));
    byId('plateClearRange').addEventListener('click', () => {
        for (const id of range.ids) plateData[id].groupId = null;
        updateWells();
    });

    byId('plateRegionForm').addEventListener('submit', event => {
        event.preventDefault();
        const name = regionName.value.trim();
        if (!name || !range || drag) return;
        for (const id of range.ids) plateData[id].region = name;
        regionName.value = '';
        updateWells();
    });
    regionName.addEventListener('input', updateActions);
    byId('plateClearRegion').addEventListener('click', () => {
        for (const id of range.ids) plateData[id].region = '';
        updateWells();
    });

    function updateActions() {
        byId('plateSetRegion').disabled = !range || Boolean(drag) || !regionName.value.trim();
        byId('plateClearRegion').disabled = !range || Boolean(drag) ||
            !range.ids.some(id => plateData[id].region);
        byId('plateFillRange').disabled = !activeGroup || !range || Boolean(drag);
        byId('plateClearRange').disabled = !range || Boolean(drag) ||
            !range.ids.some(id => plateData[id].groupId);
        byId('plateCancelRange').disabled = !range && !drag?.preview;
        byId('plateFillRow').disabled = !activeGroup || !activeWell;
        byId('plateFillColumn').disabled = !activeGroup || !activeWell;
        byId('plateClearWell').disabled = !activeWell ||
            (!plateData[activeWell].groupId && !plateData[activeWell].note && !plateData[activeWell].region);
        byId('plateClearAll').disabled = !Object.values(plateData).some(well => well.groupId || well.note || well.region);
    }

    function updateWells() {
        const selection = drag?.preview || range;
        const selectedIds = new Set(selection?.ids);
        let filled = 0;
        for (const [id, button] of wellButtons) {
            const well = plateData[id];
            const group = groups.get(well.groupId);
            if (group) filled++;
            button.style.setProperty('--well-fill', group?.color || empty);
            button.style.setProperty('--well-ink', textColor(group?.color));
            const pressed = rangeControls.hidden ? id === activeWell : selectedIds.has(id);
            button.setAttribute('aria-pressed', String(pressed));
            const cell = button.parentElement;
            const edges = regionEdges(id);
            if (edges.length) {
                cell.dataset.edges = edges.join(' ');
                cell.style.setProperty('--region-color', well.region ? regionColor(well.region) : automaticOutline);
                cell.style.setProperty('--region-style', well.region ? 'dashed' : 'solid');
            } else {
                delete cell.dataset.edges;
            }
            const description = [group?.name || '未分配', well.region].filter(Boolean).join(' · ');
            const label = well.note ? `${id} · ${description} · 有备注` : `${id} · ${description}`;
            button.setAttribute('aria-label', label);
            button.title = label;
        }

        const rangeStatus = byId('plateRangeStatus');
        if (!selection) {
            rangeStatus.textContent = '尚未选中孔位。';
        } else {
            const coordinates = selection.first === selection.last
                ? selection.first : `${selection.first}–${selection.last}`;
            const nextStep = awaitingCorner && !drag?.preview ? '可再点击对角孔扩展选区。' : '';
            rangeStatus.textContent = `已选 ${selection.ids.length} 孔（${coordinates}）。${nextStep}`;
        }
        byId('plateCount').textContent = `已布孔 ${filled} / 96`;
        byId('plateWellTitle').textContent = activeWell ? `${activeWell} 孔位` : '孔位信息';
        byId('plateWellGroup').textContent = activeWell
            ? `条件组：${groups.get(plateData[activeWell].groupId)?.name || '未分配'}` +
                (plateData[activeWell].region ? ` · 分区：${plateData[activeWell].region}` : '')
            : '请选择一个孔位。';
        byId('plateNoteField').hidden = !activeWell;
        const selectedNote = activeWell ? plateData[activeWell].note : '';
        if (note.value !== selectedNote) note.value = selectedNote;
        updateRegionLegend();
        updateActions();
    }

    function loadPlate(data) {
        titleInput.value = data.title;
        regionName.value = '';
        groups = new Map(data.groups.map(group => [group.id, group]));
        plateData = data.plateData;
        activeGroup = null;
        activeWell = null;
        range = null;
        awaitingCorner = false;
        drag = null;
        byId('plateColor').value = palette[groups.size % palette.length];
        updateTitle();
        renderGroups();
        updateWells();
    }

    titleInput.addEventListener('input', updateTitle);
    note.addEventListener('input', () => {
        plateData[activeWell].note = note.value;
        updateWells();
    });

    const groupName = byId('plateGroupName');
    groupName.addEventListener('input', () => groupName.setCustomValidity(''));
    byId('plateGroupForm').addEventListener('submit', event => {
        event.preventDefault();
        const name = groupName.value.trim();
        if (!name) {
            groupName.setCustomValidity('请输入条件组名称。');
            groupName.reportValidity();
            return;
        }
        let id;
        do {
            id = `group-${nextGroupId++}`;
        } while (groups.has(id));
        groups.set(id, { id, name, color: byId('plateColor').value });
        activeGroup = id;
        groupName.value = '';
        byId('plateColor').value = palette[groups.size % palette.length];
        renderGroups();
        groupName.focus();
    });

    byId('plateInspect').addEventListener('click', () => {
        activeGroup = null;
        updateGroupSelection();
    });

    byId('plateDeleteGroup').addEventListener('click', () => {
        const group = groups.get(activeGroup);
        if (!group || !confirm(`删除「${group.name}」并移除板上对应分组？孔位备注会保留。`)) return;
        groups.delete(activeGroup);
        for (const well of Object.values(plateData)) {
            if (well.groupId === activeGroup) well.groupId = null;
        }
        activeGroup = null;
        renderGroups();
        updateWells();
        byId('plateInspect').focus();
    });

    function fillWells(ids) {
        for (const id of ids) plateData[id].groupId = activeGroup;
        updateWells();
    }

    byId('plateFillRow').addEventListener('click', () => {
        fillWells(columns.map(column => activeWell[0] + column));
    });
    byId('plateFillColumn').addEventListener('click', () => {
        fillWells(rows.map(row => row + activeWell.slice(1)));
    });
    byId('plateClearWell').addEventListener('click', () => {
        plateData[activeWell] = blankWell();
        updateWells();
        wellButtons.get(activeWell).focus();
    });
    byId('plateClearAll').addEventListener('click', () => {
        if (!confirm('清空 96 个孔的分组、命名分区与备注？实验标题和条件组列表会保留。')) return;
        plateData = blankPlate();
        updateWells();
    });

    function confirmReplace() {
        return (!groups.size && readTitle() === defaultTitle &&
            !Object.values(plateData).some(well => well.groupId || well.note || well.region)) ||
            confirm('替换当前板图和条件组？可以先导出 JSON 模板备份。');
    }

    byId('plateExample').addEventListener('click', () => {
        if (!confirmReplace()) return;
        const exampleGroups = [
            'ISO only', 'Veh + DA', 'Sulp + DA', '0.5 μM', '5 μM', '10 μM', '50 μM', '500 μM'
        ].map((name, index) => ({ id: `example-${index}`, name, color: palette[index] }));
        const exampleWells = blankPlate();
        for (const id of wellIds) {
            exampleWells[id].groupId = exampleGroups[rows.indexOf(id[0])].id;
            exampleWells[id].region = Number(id.slice(1)) <= 6 ? 'D2L' : 'D2S';
        }
        loadPlate({
            title: 'D2L / D2S 示例布孔图',
            groups: exampleGroups,
            plateData: exampleWells
        });
        status.textContent = '已载入 D2L / D2S 示例。';
    });

    function validateTemplate(data) {
        if (!data || !Array.isArray(data.groups) || !data.plateData ||
            typeof data.plateData !== 'object' || Array.isArray(data.plateData)) {
            throw new Error('文件缺少条件组或孔位数据。');
        }

        const ids = new Set();
        const importedGroups = data.groups.map(group => {
            if (!group || typeof group.id !== 'string' || !group.id || ids.has(group.id) ||
                typeof group.name !== 'string' || !group.name.trim() ||
                typeof group.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(group.color)) {
                throw new Error('条件组信息或颜色格式无效。');
            }
            ids.add(group.id);
            return { id: group.id, name: group.name.trim().slice(0, 80), color: group.color };
        });

        const readText = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
        const importedWells = blankPlate();
        for (const [id, well] of Object.entries(data.plateData)) {
            if (!wellButtons.has(id) || !well || typeof well !== 'object' || Array.isArray(well) ||
                (well.groupId != null && !ids.has(well.groupId)) ||
                (well.note != null && typeof well.note !== 'string') ||
                (well.region != null && typeof well.region !== 'string')) {
                throw new Error('存在无效孔位或找不到对应的条件组。');
            }
            importedWells[id] = {
                groupId: well.groupId ?? null,
                note: (well.note || '').slice(0, 500),
                region: readText(well.region, 40)
            };
        }
        // Older templates stored two optional half-plate headings instead of per-well regions.
        if (typeof data.left === 'string' || typeof data.right === 'string') {
            for (const id of wellIds) {
                const legacyName = Number(id.slice(1)) <= 6 ? data.left : data.right;
                importedWells[id].region ||= readText(legacyName, 40);
            }
        }
        return {
            title: readText(data.title, 100) || defaultTitle,
            groups: importedGroups,
            plateData: importedWells
        };
    }

    byId('plateImport').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const [file] = fileInput.files;
        fileInput.value = '';
        if (!file) return;
        try {
            const imported = validateTemplate(JSON.parse(await file.text()));
            if (!confirmReplace()) return;
            loadPlate(imported);
            status.textContent = '已导入 JSON 模板。';
        } catch (error) {
            status.textContent = error instanceof SyntaxError ? '导入失败。请选择有效的 JSON 文件。'
                : `导入失败。${error.message}`;
        }
    });

    function downloadPlate(blob, extension) {
        const filename = readTitle().replace(/[<>:"/\\|?*]/g, '_').slice(0, 80);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${filename}.${extension}`;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    byId('plateExport').addEventListener('click', () => {
        const template = { title: readTitle(), groups: [...groups.values()], plateData };
        downloadPlate(new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' }), 'json');
        status.textContent = '已生成 JSON 模板。';
    });

    function wrapText(ctx, value, width) {
        const lines = [];
        let current = '';
        for (const character of value) {
            if (current && ctx.measureText(current + character).width > width) {
                lines.push(current.trimEnd());
                current = '';
            }
            current += character;
        }
        lines.push(current.trimEnd());
        return lines;
    }

    function makePng() {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const width = 1000;
        const font = 'system-ui, sans-serif';
        const title = readTitle();
        const usedIds = new Set(Object.values(plateData).map(well => well.groupId));
        const usedGroups = [...groups.values()].filter(group => usedIds.has(group.id));

        ctx.font = `700 30px ${font}`;
        const titleLines = wrapText(ctx, title, width - 64);
        const boardY = 36 + titleLines.length * 38;
        const labelY = boardY + 26;
        const boardBottom = labelY + 8 * 62 + 40;

        ctx.font = `500 19px ${font}`;
        const legend = usedGroups.map(group => ({ ...group, lines: wrapText(ctx, group.name, 270) }));
        for (const [name, count] of namedRegions()) {
            legend.push({
                region: true,
                color: regionColor(name),
                lines: wrapText(ctx, `${name} · ${count} 孔`, 270)
            });
        }
        const legendRows = [];
        for (let index = 0; index < legend.length; index += 3) {
            const items = legend.slice(index, index + 3);
            legendRows.push({ items, height: Math.max(...items.map(item => item.lines.length)) * 24 + 8 });
        }

        const height = boardBottom + 32 + (legendRows.length
            ? 42 + legendRows.reduce((sum, row) => sum + row.height, 0) : 0);
        canvas.width = width * 2;
        canvas.height = height * 2;
        ctx.scale(2, 2);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ink;
        ctx.font = `700 30px ${font}`;
        titleLines.forEach((value, index) => ctx.fillText(value, 32, 39 + index * 38));

        ctx.fillStyle = shell;
        ctx.beginPath();
        ctx.roundRect(24, boardY, width - 48, boardBottom - boardY, 21);
        ctx.fill();
        ctx.strokeStyle = line;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.fillStyle = muted;
        ctx.font = `700 18px ${font}`;
        columns.forEach((column, index) => ctx.fillText(column, 132 + index * 72, labelY));
        rows.forEach((row, index) => ctx.fillText(row, 61, labelY + (index + 1) * 62));

        for (const id of wellIds) {
            const x = 132 + (Number(id.slice(1)) - 1) * 72;
            const y = labelY + (rows.indexOf(id[0]) + 1) * 62;
            const { groupId, region } = plateData[id];
            const color = groups.get(groupId)?.color;
            const segments = {
                top: [x - 35, y - 30, x + 35, y - 30],
                right: [x + 35, y - 30, x + 35, y + 30],
                bottom: [x - 35, y + 30, x + 35, y + 30],
                left: [x - 35, y - 30, x - 35, y + 30]
            };
            ctx.strokeStyle = region ? regionColor(region) : automaticOutline;
            ctx.setLineDash(region ? [4, 3] : []);
            ctx.beginPath();
            for (const side of regionEdges(id)) {
                const [x1, y1, x2, y2] = segments[side];
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.strokeStyle = line;
            ctx.beginPath();
            ctx.arc(x, y, 25, 0, 2 * Math.PI);
            ctx.fillStyle = color || empty;
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = textColor(color);
            ctx.fillText(id, x, y);
        }

        ctx.textAlign = 'left';
        if (legendRows.length) {
            let y = boardBottom + 30;
            ctx.font = `700 21px ${font}`;
            ctx.fillStyle = ink;
            ctx.fillText(namedRegions().size ? '条件组与分区图例' : '条件组图例', 32, y);
            y += 32;
            ctx.font = `500 19px ${font}`;
            for (const row of legendRows) {
                row.items.forEach((item, index) => {
                    const x = 42 + index * 312;
                    if (item.region) {
                        ctx.strokeStyle = item.color;
                        ctx.setLineDash([4, 2]);
                        ctx.strokeRect(x - 8, y - 6, 16, 12);
                        ctx.setLineDash([]);
                        ctx.strokeStyle = line;
                    } else {
                        ctx.beginPath();
                        ctx.arc(x, y, 8, 0, 2 * Math.PI);
                        ctx.fillStyle = item.color;
                        ctx.fill();
                        ctx.stroke();
                    }
                    ctx.fillStyle = ink;
                    item.lines.forEach((value, lineIndex) => ctx.fillText(value, x + 18, y + lineIndex * 24));
                });
                y += row.height;
            }
        }
        return canvas;
    }

    byId('platePng').addEventListener('click', () => {
        try {
            makePng().toBlob(blob => {
                if (blob) downloadPlate(blob, 'png');
                status.textContent = blob ? '已生成 PNG 板图。' : '无法生成 PNG 板图。';
            }, 'image/png');
        } catch {
            status.textContent = '无法生成 PNG 板图。';
        }
    });

    updateTitle();
    renderGroups();
    updateWells();
})();
