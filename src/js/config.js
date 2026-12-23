(function (PLUGIN_ID) {
  'use strict';

  // 旧3プラグインの既知プラグインID（自動設定引き継ぎ用）
  const LEGACY_DUP_ID = 'lihdolbnnblcihcpdiiinkhbkcmkockp';
  const LEGACY_LOCK_ID = 'cgmopmhkonadcjmoeipcabamoiloifki';
  const LEGACY_REL_ID = 'kpeakjdollmlgpgidlpgniakfpgomcoa';

  const appId = kintone.app.getId();
  let appFields = {};
  let allUsers = [];
  let relatedRecordFields = [];
  let relAppFieldsCache = {};
  let currentConfig = {};

  const LOCKABLE_TYPES = [
    'SINGLE_LINE_TEXT',
    'MULTI_LINE_TEXT',
    'RICH_TEXT',
    'NUMBER',
    'CALC',
    'RADIO_BUTTON',
    'CHECK_BOX',
    'MULTI_SELECT',
    'DROP_DOWN',
    'DATE',
    'TIME',
    'DATETIME',
    'USER_SELECT',
    'ORGANIZATION_SELECT',
    'GROUP_SELECT',
    'LINK'
  ];

  const TYPE_LABELS = {
    SINGLE_LINE_TEXT: '文字列(1行)',
    MULTI_LINE_TEXT: '文字列(複数行)',
    RICH_TEXT: 'リッチテキスト',
    NUMBER: '数値',
    CALC: '計算',
    RADIO_BUTTON: 'ラジオ',
    CHECK_BOX: 'チェック',
    MULTI_SELECT: '複数選択',
    DROP_DOWN: 'ドロップダウン',
    DATE: '日付',
    TIME: '時刻',
    DATETIME: '日時',
    USER_SELECT: 'ユーザー',
    ORGANIZATION_SELECT: '組織',
    GROUP_SELECT: 'グループ',
    LINK: 'リンク'
  };

  function switchTab(tabName) {
    document.querySelectorAll('.prg-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.prg-tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
  }

  // ==========================================
  // API 取得
  // ==========================================
  async function loadAppFields() {
    const resp = await kintone.api(kintone.api.url('/k/v1/app/form/fields', true), 'GET', { app: appId });
    appFields = resp.properties || {};
    relatedRecordFields = Object.keys(appFields)
      .filter((code) => appFields[code].type === 'REFERENCE_TABLE')
      .map((code) => ({ code, label: appFields[code].label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ja'));
  }

  async function loadAllUsers() {
    const users = [];
    let offset = 0;
    const size = 100;
    try {
      while (true) {
        const resp = await kintone.api(kintone.api.url('/v1/users', true), 'GET', { size, offset });
        const batch = resp.users || [];
        users.push(...batch.filter((u) => u.valid === true));
        if (batch.length < size) break;
        offset += size;
      }
      users.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ja'));
    } catch (e) {
      console.error('ユーザー一覧取得エラー:', e);
    }
    allUsers = users;
  }

  async function getRelatedNumericFields(relatedAppId) {
    if (relAppFieldsCache[relatedAppId]) return relAppFieldsCache[relatedAppId];
    const resp = await kintone.api(kintone.api.url('/k/v1/app/form/fields', true), 'GET', { app: relatedAppId });
    const props = resp.properties || {};
    const list = Object.keys(props)
      .filter((c) => props[c].type === 'NUMBER' || props[c].type === 'CALC')
      .map((c) => ({ code: c, label: props[c].label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ja'));
    relAppFieldsCache[relatedAppId] = list;
    return list;
  }

  function populateFieldSelect(selectEl, types, selectedVal) {
    selectEl.innerHTML = '';
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '-- 選択してください --';
    selectEl.appendChild(empty);

    Object.keys(appFields)
      .filter((c) => types.includes(appFields[c].type))
      .sort((a, b) => (appFields[a].label || a).localeCompare(appFields[b].label || b, 'ja'))
      .forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c;
        opt.textContent = `${appFields[c].label} (${c})`;
        selectEl.appendChild(opt);
      });

    if (selectedVal) selectEl.value = selectedVal;
  }

  // ==========================================
  // タブ1: 二重入力チェック 行生成
  // ==========================================
  const DUP_RULE_TYPES = ['NUMBER', 'CALC', 'SINGLE_LINE_TEXT', 'MULTI_LINE_TEXT', 'DROP_DOWN', 'RADIO_BUTTON'];

  function addDupCriteriaRow(rule = { field: '', operator: '!=', value: '0', lock: false, fill: false }) {
    const tbody = document.getElementById('dup-criteria-tbody');
    const tr = document.createElement('tr');

    const td1 = document.createElement('td');
    const fSel = document.createElement('select');
    fSel.className = 'prg-input dup-r-field';
    populateFieldSelect(fSel, DUP_RULE_TYPES, rule.field || '');
    td1.appendChild(fSel);

    const td2 = document.createElement('td');
    const opSel = document.createElement('select');
    opSel.className = 'prg-input dup-r-op';
    [
      ['!=', '!= (等しくない)'],
      ['==', '== (等しい)'],
      ['>', '> (より大きい)'],
      ['>=', '>= (以上)'],
      ['<', '< (より小さい)'],
      ['<=', '<= (以下)']
    ].forEach(([v, t]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      opSel.appendChild(o);
    });
    opSel.value = rule.operator || '!=';
    td2.appendChild(opSel);

    const td3 = document.createElement('td');
    const valInp = document.createElement('input');
    valInp.type = 'text';
    valInp.className = 'prg-input dup-r-val';
    valInp.value = rule.value !== undefined ? String(rule.value) : '0';
    td3.appendChild(valInp);

    const td4 = document.createElement('td');
    td4.style.textAlign = 'center';
    const lockCb = document.createElement('input');
    lockCb.type = 'checkbox';
    lockCb.className = 'dup-r-lock';
    lockCb.checked = Boolean(rule.lock);
    td4.appendChild(lockCb);

    const td5 = document.createElement('td');
    td5.style.textAlign = 'center';
    const fillCb = document.createElement('input');
    fillCb.type = 'checkbox';
    fillCb.className = 'dup-r-fill';
    fillCb.checked = Boolean(rule.fill);
    td5.appendChild(fillCb);

    const td6 = document.createElement('td');
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'prg-btn prg-btn-xs prg-btn-danger';
    delBtn.textContent = '削除';
    delBtn.addEventListener('click', () => tr.remove());
    td6.appendChild(delBtn);

    tr.append(td1, td2, td3, td4, td5, td6);
    tbody.appendChild(tr);
  }

  function addDupExclusionRow(tbodyId, rule = { field: '', operator: '==', value: '' }) {
    const tbody = document.getElementById(tbodyId);
    const tr = document.createElement('tr');

    const td1 = document.createElement('td');
    const fSel = document.createElement('select');
    fSel.className = 'prg-input dup-e-field';
    populateFieldSelect(fSel, DUP_RULE_TYPES, rule.field || '');
    td1.appendChild(fSel);

    const td2 = document.createElement('td');
    const opSel = document.createElement('select');
    opSel.className = 'prg-input dup-e-op';
    [
      ['==', '== (等しい)'],
      ['!=', '!= (等しくない)'],
      ['includes', '含む'],
      ['not_includes', '含まない']
    ].forEach(([v, t]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      opSel.appendChild(o);
    });
    opSel.value = rule.operator || '==';
    td2.appendChild(opSel);

    const td3 = document.createElement('td');
    const valInp = document.createElement('input');
    valInp.type = 'text';
    valInp.className = 'prg-input dup-e-val';
    valInp.value = rule.value !== undefined ? String(rule.value) : '';
    td3.appendChild(valInp);

    const td4 = document.createElement('td');
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'prg-btn prg-btn-xs prg-btn-danger';
    delBtn.textContent = '削除';
    delBtn.addEventListener('click', () => tr.remove());
    td4.appendChild(delBtn);

    tr.append(td1, td2, td3, td4);
    tbody.appendChild(tr);
  }

  // ==========================================
  // タブ2: フィールドロック リスト描画
  // ==========================================
  function updateLockCounts() {
    document.getElementById('lock-field-count').textContent = String(
      document.querySelectorAll('#lock-field-list input[type="checkbox"]:checked').length
    );
    document.getElementById('lock-user-count').textContent = String(
      document.querySelectorAll('#lock-user-list input[type="checkbox"]:checked').length
    );
  }

  function renderLockLists(savedFields, savedUsers) {
    const fieldBox = document.getElementById('lock-field-list');
    fieldBox.innerHTML = '';

    Object.keys(appFields)
      .filter((c) => LOCKABLE_TYPES.includes(appFields[c].type))
      .sort((a, b) => (appFields[a].label || a).localeCompare(appFields[b].label || b, 'ja'))
      .forEach((c) => {
        const f = appFields[c];
        const lbl = document.createElement('label');
        lbl.className = 'prg-check-item';
        lbl.dataset.search = `${f.label} ${c}`.toLowerCase();

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = c;
        cb.checked = savedFields.includes(c);
        cb.addEventListener('change', updateLockCounts);

        const text = document.createElement('span');
        text.textContent = `${f.label} (${c})`;

        const badge = document.createElement('span');
        badge.className = 'prg-badge';
        badge.textContent = TYPE_LABELS[f.type] || f.type;

        lbl.append(cb, text, badge);
        fieldBox.appendChild(lbl);
      });

    const userBox = document.getElementById('lock-user-list');
    userBox.innerHTML = '';
    allUsers.forEach((u) => {
      const lbl = document.createElement('label');
      lbl.className = 'prg-check-item';
      lbl.dataset.search = `${u.name || ''} ${u.code || ''} ${u.email || ''}`.toLowerCase();

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = u.code;
      cb.checked = savedUsers.includes(u.code) || savedUsers.includes(u.email) || savedUsers.includes(u.name);
      cb.addEventListener('change', updateLockCounts);

      const text = document.createElement('span');
      text.textContent = `${u.name} (${u.code})`;

      lbl.append(cb, text);
      userBox.appendChild(lbl);
    });

    updateLockCounts();
  }

  // ==========================================
  // タブ3: 関連レコード合計 設定ブロック
  // ==========================================
  function updateRelTitles() {
    document.querySelectorAll('#rel-settings-container .prg-rel-card').forEach((card, idx) => {
      const t = card.querySelector('.prg-rel-title');
      if (t) t.textContent = `関連レコード設定 ${idx + 1}`;
    });
  }

  async function renderRelNumericCheckboxes(container, relatedFieldCode, selectedSumFields) {
    container.innerHTML = '<div style="color:#7f8c8d;font-size:12px;">読み込み中...</div>';
    const meta = appFields[relatedFieldCode];
    if (!meta || !meta.referenceTable) {
      container.innerHTML = '<div style="color:#7f8c8d;font-size:12px;">関連レコード一覧を選択すると数値フィールドが表示されます</div>';
      return;
    }

    try {
      const numFields = await getRelatedNumericFields(meta.referenceTable.relatedApp.app);
      container.innerHTML = '';
      if (numFields.length === 0) {
        container.innerHTML = '<div style="color:#7f8c8d;font-size:12px;">数値・計算フィールドがありません</div>';
        return;
      }

      const grid = document.createElement('div');
      grid.className = 'prg-rel-fields-grid';
      const selectedCodes = new Set((selectedSumFields || []).map((f) => f.code));

      numFields.forEach((nf) => {
        const lbl = document.createElement('label');
        lbl.style.cssText = 'display:flex;align-items:center;gap:6px;cursor:pointer;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'rel-sum-cb';
        cb.value = nf.code;
        cb.dataset.label = nf.label;
        cb.checked = selectedCodes.has(nf.code);
        lbl.append(cb, document.createTextNode(`${nf.label} (${nf.code})`));
        grid.appendChild(lbl);
      });
      container.appendChild(grid);
    } catch (e) {
      container.innerHTML = '<div style="color:#e74c3c;font-size:12px;">関連先アプリのフィールド取得に失敗しました</div>';
    }
  }

  async function addRelSettingCard(savedData = null) {
    const container = document.getElementById('rel-settings-container');
    const card = document.createElement('div');
    card.className = 'prg-rel-card';

    const head = document.createElement('div');
    head.className = 'prg-rel-card-head';
    const title = document.createElement('strong');
    title.className = 'prg-rel-title';
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'prg-btn prg-btn-xs prg-btn-danger';
    delBtn.textContent = '削除';
    delBtn.addEventListener('click', () => {
      card.remove();
      updateRelTitles();
    });
    head.append(title, delBtn);

    const fieldDiv = document.createElement('div');
    fieldDiv.className = 'prg-field';
    const lbl = document.createElement('label');
    lbl.className = 'prg-label';
    lbl.textContent = '関連レコード一覧フィールド';
    const sel = document.createElement('select');
    sel.className = 'prg-input rel-field-select';
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent =
      relatedRecordFields.length > 0 ? '-- 選択してください --' : '（このアプリに関連レコード一覧はありません）';
    sel.appendChild(empty);
    relatedRecordFields.forEach((rf) => {
      const opt = document.createElement('option');
      opt.value = rf.code;
      opt.textContent = `${rf.label} (${rf.code})`;
      sel.appendChild(opt);
    });
    fieldDiv.append(lbl, sel);

    const sumWrap = document.createElement('div');
    const sumLbl = document.createElement('label');
    sumLbl.className = 'prg-label';
    sumLbl.textContent = '合計する数値フィールド';
    const fieldsHost = document.createElement('div');
    fieldsHost.innerHTML =
      '<div style="color:#7f8c8d;font-size:12px;">関連レコード一覧を選択すると数値フィールドが表示されます</div>';
    sumWrap.append(sumLbl, fieldsHost);

    sel.addEventListener('change', () => {
      renderRelNumericCheckboxes(fieldsHost, sel.value, []);
    });

    card.append(head, fieldDiv, sumWrap);
    container.appendChild(card);
    updateRelTitles();

    if (savedData && savedData.relatedFieldCode) {
      sel.value = savedData.relatedFieldCode;
      await renderRelNumericCheckboxes(fieldsHost, savedData.relatedFieldCode, savedData.sumFields || []);
    }
  }

  // ==========================================
  // 設定のUI反映
  // ==========================================
  async function applyConfigToUI(cfg) {
    currentConfig = { ...cfg };

    // タブ1: 二重入力チェック
    document.getElementById('dup-enabled').checked = cfg.dupEnabled !== 'false';
    populateFieldSelect(document.getElementById('dup-date-field'), ['DATE'], cfg.dupDateField || '');
    populateFieldSelect(
      document.getElementById('dup-property-field'),
      ['SINGLE_LINE_TEXT', 'DROP_DOWN', 'RADIO_BUTTON', 'NUMBER', 'LINK', 'RECORD_NUMBER'],
      cfg.dupPropertyField || ''
    );
    document.getElementById('dup-always-block').checked = cfg.dupAlwaysBlock === 'true';

    const cBody = document.getElementById('dup-criteria-tbody');
    cBody.innerHTML = '';
    const criteria = safeParse(cfg.dupCriteria, []);
    if (criteria.length > 0) criteria.forEach((r) => addDupCriteriaRow(r));
    else addDupCriteriaRow();

    const eBody = document.getElementById('dup-exc-tbody');
    eBody.innerHTML = '';
    const exclusions = safeParse(cfg.dupExclusions, []);
    if (exclusions.length > 0) exclusions.forEach((r) => addDupExclusionRow('dup-exc-tbody', r));
    else addDupExclusionRow('dup-exc-tbody');

    const eeBody = document.getElementById('dup-exist-exc-tbody');
    eeBody.innerHTML = '';
    const existExclusions = safeParse(cfg.dupExistingExclusions, []);
    if (existExclusions.length > 0) existExclusions.forEach((r) => addDupExclusionRow('dup-exist-exc-tbody', r));
    else addDupExclusionRow('dup-exist-exc-tbody');

    // タブ2: フィールドロック
    document.getElementById('lock-enabled').checked = cfg.lockEnabled !== 'false';
    document.getElementById('lock-show-highlight').checked = cfg.lockShowHighlight !== 'false';
    document.getElementById('lock-show-note').checked = cfg.lockShowNote !== 'false';
    const savedLockFields = safeParse(cfg.lockFields, []);
    const savedAdminUsers = (cfg.lockAdminUsers || '')
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    renderLockLists(savedLockFields, savedAdminUsers);

    // タブ3: 関連レコード合計
    document.getElementById('rel-enabled').checked = cfg.relEnabled !== 'false';
    const relHost = document.getElementById('rel-settings-container');
    relHost.innerHTML = '';
    const relSettings = safeParse(cfg.relSettings, []);
    if (relSettings.length > 0) {
      for (const s of relSettings) {
        await addRelSettingCard(s);
      }
    } else if (relatedRecordFields.length > 0) {
      await addRelSettingCard(null);
    }
  }

  function safeParse(str, fallback) {
    if (!str) return fallback;
    try {
      return JSON.parse(str);
    } catch (e) {
      return fallback;
    }
  }

  // ==========================================
  // 旧3プラグイン自動引き継ぎ & JSON入出力
  // ==========================================
  async function autoMigrateFromLegacy() {
    let dupCfg = null;
    let lockCfg = null;
    let relCfg = null;

    try {
      const c = kintone.plugin.app.getConfig(LEGACY_DUP_ID);
      if (c && Object.keys(c).length > 0) dupCfg = c;
    } catch (e) {}

    try {
      const c = kintone.plugin.app.getConfig(LEGACY_LOCK_ID);
      if (c && Object.keys(c).length > 0) lockCfg = c;
    } catch (e) {}

    try {
      const c = kintone.plugin.app.getConfig(LEGACY_REL_ID);
      if (c && Object.keys(c).length > 0) relCfg = c;
    } catch (e) {}

    if (!dupCfg && !lockCfg && !relCfg) {
      alert(
        '同一アプリ上の旧3プラグイン設定を直接読み込めませんでした。\n' +
          '旧プラグインが無効化されている場合は、有効な状態で再度お試しください。'
      );
      return;
    }

    const merged = { ...currentConfig };
    const loaded = [];

    if (dupCfg) {
      merged.dupEnabled = 'true';
      if (dupCfg.dateField) merged.dupDateField = dupCfg.dateField;
      if (dupCfg.propertyField) merged.dupPropertyField = dupCfg.propertyField;
      if (dupCfg.alwaysBlock !== undefined) merged.dupAlwaysBlock = dupCfg.alwaysBlock;
      if (dupCfg.criteria) merged.dupCriteria = dupCfg.criteria;
      if (dupCfg.exclusions) merged.dupExclusions = dupCfg.exclusions;
      if (dupCfg.existingExclusions) merged.dupExistingExclusions = dupCfg.existingExclusions;
      const cLen = safeParse(dupCfg.criteria, []).length;
      const eLen = safeParse(dupCfg.exclusions, []).length + safeParse(dupCfg.existingExclusions, []).length;
      loaded.push(`二重入力チェック（ルール ${cLen}件 / 除外 ${eLen}件）`);
    }

    if (lockCfg) {
      merged.lockEnabled = 'true';
      if (lockCfg.lockFields) merged.lockFields = lockCfg.lockFields;
      if (lockCfg.adminUsers !== undefined) merged.lockAdminUsers = lockCfg.adminUsers;
      if (lockCfg.showHighlight !== undefined) merged.lockShowHighlight = lockCfg.showHighlight;
      if (lockCfg.showNote !== undefined) merged.lockShowNote = lockCfg.showNote;
      const fLen = safeParse(lockCfg.lockFields, []).length;
      const uLen = (lockCfg.adminUsers || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean).length;
      loaded.push(`フィールドロック（対象 ${fLen}項目 / 管理者 ${uLen}名）`);
    }

    if (relCfg) {
      merged.relEnabled = 'true';
      if (relCfg.settings) merged.relSettings = relCfg.settings;
      const rLen = safeParse(relCfg.settings, []).length;
      loaded.push(`関連レコード合計（設定 ${rLen}件）`);
    }

    await applyConfigToUI(merged);
    alert(
      `以下の旧プラグインから設定を取り込みました：\n・${loaded.join('\n・')}\n\n各タブの内容を確認のうえ「設定を保存」を押してください。`
    );
  }

  function buildConfigObject() {
    const dupEnabled = document.getElementById('dup-enabled').checked;
    const dupDateField = document.getElementById('dup-date-field').value;
    const dupPropertyField = document.getElementById('dup-property-field').value;
    const dupAlwaysBlock = document.getElementById('dup-always-block').checked;

    const dupCriteria = [];
    document.querySelectorAll('#dup-criteria-tbody tr').forEach((tr) => {
      const field = tr.querySelector('.dup-r-field').value;
      if (!field) return;
      dupCriteria.push({
        field,
        operator: tr.querySelector('.dup-r-op').value,
        value: tr.querySelector('.dup-r-val').value,
        lock: tr.querySelector('.dup-r-lock').checked,
        fill: tr.querySelector('.dup-r-fill').checked
      });
    });

    const dupExclusions = [];
    document.querySelectorAll('#dup-exc-tbody tr').forEach((tr) => {
      const field = tr.querySelector('.dup-e-field').value;
      if (!field) return;
      dupExclusions.push({
        field,
        operator: tr.querySelector('.dup-e-op').value,
        value: tr.querySelector('.dup-e-val').value
      });
    });

    const dupExistingExclusions = [];
    document.querySelectorAll('#dup-exist-exc-tbody tr').forEach((tr) => {
      const field = tr.querySelector('.dup-e-field').value;
      if (!field) return;
      dupExistingExclusions.push({
        field,
        operator: tr.querySelector('.dup-e-op').value,
        value: tr.querySelector('.dup-e-val').value
      });
    });

    const lockEnabled = document.getElementById('lock-enabled').checked;
    const lockFields = Array.from(document.querySelectorAll('#lock-field-list input[type="checkbox"]:checked')).map(
      (cb) => cb.value
    );
    const lockAdminUsers = Array.from(document.querySelectorAll('#lock-user-list input[type="checkbox"]:checked')).map(
      (cb) => cb.value
    );

    const relEnabled = document.getElementById('rel-enabled').checked;
    const relSettings = [];
    document.querySelectorAll('#rel-settings-container .prg-rel-card').forEach((card) => {
      const relatedFieldCode = card.querySelector('.rel-field-select').value;
      if (!relatedFieldCode) return;
      const sumFields = Array.from(card.querySelectorAll('.rel-sum-cb:checked')).map((cb) => ({
        code: cb.value,
        label: cb.dataset.label
      }));
      if (sumFields.length > 0) {
        relSettings.push({ relatedFieldCode, sumFields });
      }
    });

    return {
      dupEnabled: String(dupEnabled),
      dupDateField,
      dupPropertyField,
      dupAlwaysBlock: String(dupAlwaysBlock),
      dupCriteria: JSON.stringify(dupCriteria),
      dupExclusions: JSON.stringify(dupExclusions),
      dupExistingExclusions: JSON.stringify(dupExistingExclusions),
      lockEnabled: String(lockEnabled),
      lockFields: JSON.stringify(lockFields),
      lockAdminUsers: lockAdminUsers.join('\n'),
      lockShowHighlight: String(document.getElementById('lock-show-highlight').checked),
      lockShowNote: String(document.getElementById('lock-show-note').checked),
      relEnabled: String(relEnabled),
      relSettings: JSON.stringify(relSettings)
    };
  }

  function saveConfig() {
    const newConfig = buildConfigObject();

    if (newConfig.dupEnabled === 'true') {
      if (!newConfig.dupDateField || !newConfig.dupPropertyField) {
        switchTab('dup');
        alert('二重入力チェックを有効にする場合、日付フィールドと物件フィールドは必須です。');
        return;
      }
    }

    if (newConfig.lockEnabled === 'true') {
      const lf = safeParse(newConfig.lockFields, []);
      if (lf.length === 0) {
        switchTab('lock');
        alert('フィールドロックを有効にする場合、ロック対象フィールドを1つ以上選択してください。');
        return;
      }
      if (!newConfig.lockAdminUsers) {
        const ok = confirm(
          '【確認】管理者ユーザーが未選択のため、全ユーザーがロック対象フィールドを編集不可になります。\nこのまま保存しますか？'
        );
        if (!ok) {
          switchTab('lock');
          return;
        }
      }
    }

    kintone.plugin.app.setConfig(newConfig, () => {
      alert('設定を保存しました。アプリを更新してください。');
      window.location.href = `/k/admin/app/${appId}/plugin/`;
    });
  }

  // ==========================================
  // 初期化
  // ==========================================
  async function init() {
    document.querySelectorAll('.prg-tab').forEach((b) => {
      b.addEventListener('click', () => switchTab(b.dataset.tab));
    });

    try {
      await Promise.all([loadAppFields(), loadAllUsers()]);
      const saved = kintone.plugin.app.getConfig(PLUGIN_ID) || {};
      await applyConfigToUI(saved);
    } catch (e) {
      console.error('設定画面初期化エラー:', e);
      alert('初期化に失敗しました: ' + e.message);
    }

    document.getElementById('prg-auto-migrate-btn').addEventListener('click', autoMigrateFromLegacy);
    document.getElementById('prg-import-json-btn').addEventListener('click', () => {
      document.getElementById('prg-import-file').click();
    });
    document.getElementById('prg-import-file').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const json = JSON.parse(ev.target.result);
          await applyConfigToUI({ ...currentConfig, ...json });
          alert('JSONから設定を読み込みました。内容を確認して「設定を保存」を押してください。');
        } catch (err) {
          alert('JSONの読み込みに失敗しました: ' + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
    document.getElementById('prg-export-json-btn').addEventListener('click', () => {
      const obj = buildConfigObject();
      const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'record_guard_plugin_config.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    document.getElementById('dup-add-rule-btn').addEventListener('click', () => addDupCriteriaRow());
    document.getElementById('dup-add-exc-btn').addEventListener('click', () => addDupExclusionRow('dup-exc-tbody'));
    document
      .getElementById('dup-add-exist-exc-btn')
      .addEventListener('click', () => addDupExclusionRow('dup-exist-exc-tbody'));

    document.getElementById('lock-field-search').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase().trim();
      document.querySelectorAll('#lock-field-list .prg-check-item').forEach((item) => {
        item.style.display = !q || item.dataset.search.includes(q) ? 'flex' : 'none';
      });
    });
    document.getElementById('lock-user-search').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase().trim();
      document.querySelectorAll('#lock-user-list .prg-check-item').forEach((item) => {
        item.style.display = !q || item.dataset.search.includes(q) ? 'flex' : 'none';
      });
    });

    document.getElementById('rel-add-setting-btn').addEventListener('click', () => addRelSettingCard(null));
    document.getElementById('save-button').addEventListener('click', saveConfig);
    document.getElementById('cancel-button').addEventListener('click', () => {
      window.location.href = `/k/admin/app/${appId}/plugin/`;
    });
  }

  init();
})(kintone.$PLUGIN_ID);
