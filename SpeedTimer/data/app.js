/* ---------------------------
   Storage keys & helpers
   --------------------------- */
let raceGroups = [];

const STORAGE_KEYS = {
  settings: 'race_settings_v1',
  results: 'race_results_v1'
};

const readGroups = () => raceGroups;
const writeGroups = (arr) => {
  raceGroups = arr;
  saveGroupsToEsp(raceGroups);
};

const readSettings = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.settings) || '{}');
const writeSettings = (obj) => localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(obj));

const readResults = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.results) || '[]');
const writeResults = (arr) => localStorage.setItem(STORAGE_KEYS.results, JSON.stringify(arr));

/* ---------------------------
   Global state
   --------------------------- */
let raceModal;
let sortDirection = 'desc';
let playerChoices, globalGroupChoices;
let currentGroupForTimer = 'All';
let stopwatch = { startTime: 0, intervalId: null, running: false };
let results = [];

/* ---------------------------
   Init
   --------------------------- */
document.addEventListener('DOMContentLoaded', async () => {
  // Apply saved theme
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme) document.documentElement.setAttribute('data-bs-theme', savedTheme);

  await loadGroupsFromEsp();
  connectWebSocket();

  raceModal = new bootstrap.Modal(document.getElementById('raceModal'), { backdrop: 'static', keyboard: false });

  playerChoices = new Choices('#playerSelect', { allowHTML: false, searchPlaceholderValue: "Search or select player", itemSelectText: 'Press to select' });
  playerChoices.passedElement.element.addEventListener('addItem', updateNextButtonState);

  globalGroupChoices = new Choices('#globalGroupSelect', { allowHTML: false, searchEnabled: false, itemSelectText: 'Press to select' });
  globalGroupChoices.passedElement.element.addEventListener('addItem', onGlobalGroupChange);

  loadGroupFilters();
  loadPlayersToSelect();
  loadSettings();
  loadResults();
  fetchEsp32Address();

  setupUIEventListeners();
});

/* ---------------------------
   Settings
   --------------------------- */
function loadSettings() {
  const settings = readSettings();
  document.getElementById('distanceInput').value = settings.distance ?? 30;
}

function saveSettings() {
  const distance = parseFloat(document.getElementById('distanceInput').value);
  writeSettings({ distance });
}

/* ---------------------------
   Group management
   --------------------------- */
function addGroup(name) {
  if (!name?.trim()) return alert('Enter a group name');
  let groups = readGroups();
  if (groups.some(g => g.name === name)) return alert('Group already exists');

  groups.push({ name, players: [] });
  writeGroups(groups);

  currentGroupForTimer = name;
  loadGroupFilters();
  showCurrentGroup(name);
}

function renameGroup(oldName, newName) {
  if (!newName?.trim()) return;
  let groups = readGroups();
  const group = groups.find(g => g.name === oldName);
  if (!group || oldName === newName) return;

  group.name = newName;
  writeGroups(groups);

  loadGroupFilters();
  showCurrentGroup(newName);
}

function deleteGroup(name) {
  if (!confirm(`Are you sure you want to delete the group '${name}'? This action cannot be undone.`)) return;
  let groups = readGroups();
  groups = groups.filter(g => g.name !== name);
  writeGroups(groups);

  currentGroupForTimer = 'All';
  loadGroupFilters();
  hideCurrentGroup();
  loadPlayersToSelect();
}

function loadGroupFilters() {
  const groups = raceGroups.map(g => ({ value: g.name, label: g.name }));
  groups.unshift({ value: 'All', label: 'All' });

  if (!globalGroupChoices) return;

  globalGroupChoices.clearStore();
  globalGroupChoices.setChoices(groups, 'value', 'label', true);

  const currentValue = currentGroupForTimer || 'All';
  if (groups.some(g => g.value === currentValue)) {
    globalGroupChoices.setChoiceByValue(currentValue);
  }
}

function showCurrentGroup(groupName) {
  const group = raceGroups.find(g => g.name === groupName);
  if (!group) return hideCurrentGroup();

  document.getElementById('currentGroupName').textContent = group.name;
  document.getElementById('playerCount').textContent = `${group.players.length} player${group.players.length !== 1 ? 's' : ''}`;
  document.getElementById('currentGroupSection').classList.remove('d-none');
  document.getElementById('emptyGroupState').classList.add('d-none');
  renderPlayerListManage();
}

function hideCurrentGroup() {
  document.getElementById('currentGroupSection').classList.add('d-none');
  document.getElementById('emptyGroupState').classList.remove('d-none');
}

/* ---------------------------
   Players management
   --------------------------- */
function loadPlayersToSelect() {
  const effectiveGroups = currentGroupForTimer === 'All' ? raceGroups : raceGroups.filter(g => g.name === currentGroupForTimer);
  const choices = effectiveGroups.map(g => ({ label: g.name, choices: g.players.map(p => ({ value: p, label: p })) }));
  playerChoices.clearStore();
  playerChoices.setChoices([{ value: '', label: 'Select player', placeholder: true }, ...choices], 'value', 'label', false);

  const selectableValues = getSelectablePlayerValues();
  const current = playerChoices.getValue(true);
  if (!current || !selectableValues.includes(current)) playerChoices.setChoiceByValue(selectableValues[0] || '');

  updateNextButtonState();
}

function getSelectablePlayerValues() {
  return playerChoices._store?.choices?.filter(c => !c.disabled && !c.placeholder).map(c => String(c.value)) || [];
}

function addPlayerManage() {
  const name = document.getElementById('newPlayerNameManage').value.trim();
  const selectedGroup = globalGroupChoices.getValue(true);
  if (!name) return alert('Enter player name');
  if (!selectedGroup) return alert('Select a group first');

  const group = raceGroups.find(g => g.name === selectedGroup);
  if (!group || group.players.includes(name)) return alert('Player exists in this group');

  group.players.push(name);
  writeGroups(raceGroups);

  document.getElementById('newPlayerNameManage').value = '';
  loadPlayersToSelect();
  loadGroupFilters();
  showCurrentGroup(selectedGroup);
}

function removePlayerFromList(groupName, playerName) {
  if (!confirm(`Remove '${playerName}' from '${groupName}'?`)) return;
  const group = raceGroups.find(g => g.name === groupName);
  if (!group) return;

  group.players = group.players.filter(p => p !== playerName);
  writeGroups(raceGroups);

  loadPlayersToSelect();
  loadGroupFilters();
  showCurrentGroup(groupName);
}

function renderPlayerListManage() {
  const playerList = document.getElementById('playerListManage');
  const selectedGroup = globalGroupChoices.getValue(true);
  playerList.innerHTML = '';

  if (!selectedGroup || selectedGroup === 'All') return;

  const group = raceGroups.find(g => g.name === selectedGroup);
  if (!group) return playerList.innerHTML = '<div class="list-group-item text-muted">Group not found.</div>';
  if (!group.players.length) return playerList.innerHTML = '<div class="list-group-item text-muted">No players in this group yet.</div>';

  group.players.forEach(player => {
    const li = document.createElement('div');
    li.className = 'list-group-item d-flex justify-content-between align-items-center';
    li.innerHTML = `
      <div class="d-flex align-items-center">
        <i class="bi bi-person-circle me-2 text-muted"></i>
        <span>${player}</span>
      </div>
      <button class="btn btn-sm btn-outline-danger" onclick="removePlayerFromList('${group.name}', '${player}')">
        <i class="bi bi-trash"></i>
      </button>
    `;
    playerList.appendChild(li);
  });
}

/* ---------------------------
   Race / stopwatch logic
   --------------------------- */
function formatTime(ms) {
  const totalHundredths = Math.floor(ms / 10);
  const hundredths = totalHundredths % 100;
  const seconds = Math.floor(totalHundredths / 100) % 60;
  const minutes = Math.floor(totalHundredths / 6000);
  return `${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')}:${String(hundredths).padStart(2,'0')}`;
}

function updateTimeDisplay() {
  const display = document.getElementById('timeDisplay');
  display.textContent = formatTime(Date.now() - stopwatch.startTime);
}

function startStopwatch() {
  stopwatch.startTime = Date.now();
  stopwatch.running = true;
  updateTimeDisplay();
  stopwatch.intervalId = setInterval(updateTimeDisplay, 33);
}

function stopStopwatch() {
  if (stopwatch.intervalId) clearInterval(stopwatch.intervalId);
  stopwatch.running = false;
}

function startRaceSequence() {
  const name = playerChoices.getValue(true);
  if (!name) return alert('Select or add a player first');

  const startBtn = document.getElementById('startBtn');
  startBtn.disabled = true;

  if (!socket || socket.readyState !== WebSocket.OPEN) {
    alert('Not connected to ESP32');
    startBtn.disabled = false;
    return;
  }

  socket.send(JSON.stringify({ type: 'start' }));

    document.getElementById('selectedPlayerName').innerText = name;
    raceModal.show();
    startStopwatch();
    startBtn.disabled = false;
}

function selectNextPlayer() {
  const values = getSelectablePlayerValues();
  if (!values.length) return alert('No players to select');
  const current = playerChoices.getValue(true);
  const idx = Math.max(-1, values.indexOf(current));
  if (idx < values.length - 1) playerChoices.setChoiceByValue(values[idx + 1]);
  updateNextButtonState();
}

function updateNextButtonState() {
  const values = getSelectablePlayerValues();
  const current = playerChoices.getValue(true);
  const idx = Math.max(-1, values.indexOf(current));
  document.getElementById('nextBtn').disabled = idx >= values.length - 1;
}

function nextAndStart() { selectNextPlayer(); startRaceSequence(); }

function cancelActiveRace() {
  if (stopwatch.running) stopStopwatch();
  raceModal.hide();
  document.getElementById('status').innerText = 'Race cancelled.';
  
  // Notify ESP
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'cancel' }));
  }
}


function onFinishDetected() {
  if (!stopwatch.running) return;
  const elapsedMs = Date.now() - stopwatch.startTime;
  stopStopwatch();
  raceModal.hide();

  const player = playerChoices.getValue(true) || 'Unknown';
  const playerGroup = raceGroups.find(g => g.players.includes(player))?.name || 'N/A';
  const distance = readSettings().distance || 0;
  const secs = elapsedMs / 1000;
  const speed = (distance && secs > 0) ? (distance / secs) : null;

  results.push({ player, group: playerGroup, distance, time: secs.toFixed(3), speed: speed?.toFixed(3) ?? '-' });
  renderResults();
  saveResults();

  // Notify ESP
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: 'finish' }));
  }
}

/* ---------------------------
   Results handling
   --------------------------- */
function loadResults() { results = readResults(); renderResults(); }
function saveResults() { writeResults(results); }

function renderResults() {
  const tbody = document.querySelector('#resultsTable tbody');
  tbody.innerHTML = '';
  const selected = currentGroupForTimer || 'All';
  const visible = selected === 'All' ? results : results.filter(r => r.group === selected);
  visible.forEach(r => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${r.player} <span class="badge bg-secondary ms-1">${r.group}</span></td>
      <td class="text-center">${r.time}</td>
      <td class="text-center">${r.speed}</td>
      <td class="text-end"><button class="btn btn-sm btn-outline-danger" onclick="deleteResult(${results.indexOf(r)})"><i class="bi bi-trash"></i></button></td>
    `;
    tbody.appendChild(tr);
  });
}

window.deleteResult = (i) => { results.splice(i,1); renderResults(); saveResults(); };

function sortResultsBySpeed() {
  results.sort((a, b) => {
    const aVal = a.speed === '-' ? Infinity : parseFloat(a.speed);
    const bVal = b.speed === '-' ? Infinity : parseFloat(b.speed);
    return sortDirection === 'desc' ? bVal - aVal : aVal - bVal;
  });
  sortDirection = sortDirection === 'desc' ? 'asc' : 'desc';
  document.getElementById('sortBtn').innerHTML = sortDirection === 'desc' ? '<i class="bi bi-sort-down"></i> Sort' : '<i class="bi bi-sort-up"></i> Sort';
  renderResults();
  saveResults();
}

function clearResults() {
  if (confirm('Are you sure you want to clear all results? This action cannot be undone.')) {
    results = [];
    renderResults();
    saveResults();
  }
}

function copyResults() {
  const selected = currentGroupForTimer || 'All';
  const visible = selected === 'All' ? results : results.filter(r => r.group === selected);

  if (visible.length === 0) {
    alert('There are no results to copy.');
    return;
  }

  // Updated header without Group
  const header = 'Player\t\tTime (s)\t\tSpeed (m/s)';

  // Map without the group column
  const tsv = visible.map(r => `${r.player}\t\t${r.time}\t\t${r.speed}`).join('\n');
  const fullTsv = `${header}\n${tsv}`;

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(fullTsv).then(() => {
      const statusDiv = document.getElementById('status');
      statusDiv.innerText = 'Results copied to clipboard.';
      statusDiv.classList.remove('text-danger', 'text-warning', 'text-muted');
      statusDiv.classList.add('text-success');
      setTimeout(() => {
        if (statusDiv.innerText === 'Results copied to clipboard.') {
          statusDiv.innerText = '';
          statusDiv.classList.remove('text-success');
        }
      }, 3000);
    }).catch(err => {
      console.error('Failed to copy results: ', err);
      const statusDiv = document.getElementById('status');
      statusDiv.innerText = 'Failed to copy results.';
      statusDiv.classList.remove('text-success', 'text-warning', 'text-muted');
      statusDiv.classList.add('text-danger');
      alert('Failed to copy results. Your browser might not support this feature or might require permissions.');
    });
  } else {
    // Fallback for insecure contexts
    const textArea = document.createElement('textarea');
    textArea.value = fullTsv;
    textArea.style.position = 'fixed';
    textArea.style.left = '-9999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
      document.execCommand('copy');
      const statusDiv = document.getElementById('status');
      statusDiv.innerText = 'Results copied to clipboard.';
      statusDiv.classList.remove('text-danger', 'text-warning', 'text-muted');
      statusDiv.classList.add('text-success');
      setTimeout(() => {
        if (statusDiv.innerText === 'Results copied to clipboard.') {
          statusDiv.innerText = '';
          statusDiv.classList.remove('text-success');
        }
      }, 3000);
    } catch (err) {
      console.error('Fallback: Oops, unable to copy', err);
      const statusDiv = document.getElementById('status');
      statusDiv.innerText = 'Failed to copy results.';
      statusDiv.classList.remove('text-success', 'text-warning', 'text-muted');
      statusDiv.classList.add('text-danger');
      alert('Failed to copy results.');
    }
    document.body.removeChild(textArea);
  }
}

/* ---------------------------
   ESP32 Integration
   --------------------------- */
let socket;

function connectWebSocket() {
  const statusDiv = document.getElementById('status');
  statusDiv.innerText = 'Connecting to ESP32...';
  statusDiv.classList.remove('text-success', 'text-danger', 'text-muted');
  statusDiv.classList.add('text-warning');

  socket = new WebSocket(`ws://${window.location.hostname}:81`);

  socket.onopen = () => {
    statusDiv.innerText = 'Connected to ESP32.';
    statusDiv.classList.remove('text-warning', 'text-danger', 'text-muted');
    statusDiv.classList.add('text-success');
    console.log('WebSocket connected.');
  };
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === 'finish' && data.time) onFinishDetectedFromESP(data.time);
    } catch(e) { console.error(e); }
  };
  socket.onclose = () => {
    statusDiv.innerText = 'Disconnected. Retrying...';
    statusDiv.classList.remove('text-success', 'text-danger', 'text-muted');
    statusDiv.classList.add('text-warning');
    setTimeout(connectWebSocket, 3000);
  };
  socket.onerror = (err) => {
    statusDiv.innerText = 'Connection error.';
    statusDiv.classList.remove('text-success', 'text-warning', 'text-muted');
    statusDiv.classList.add('text-danger');
    console.error(err);
    socket.close();
  };
}

function onFinishDetectedFromESP(elapsedMs) {
  if (!stopwatch.running) return;
  stopStopwatch();
  raceModal.hide();
  const player = playerChoices.getValue(true) || 'Unknown';
  const playerGroup = raceGroups.find(g => g.players.includes(player))?.name || 'N/A';
  const distance = readSettings().distance || 0;
  const secs = elapsedMs / 1000;
  const speed = (distance && secs > 0) ? (distance / secs) : null;
  results.push({ player, group: playerGroup, distance, time: secs.toFixed(3), speed: speed?.toFixed(3) ?? '-' });
  renderResults();
  saveResults();
}

async function saveGroupsToEsp(groups) {
  try {
    const res = await fetch('/groups.json', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(groups) });
    document.getElementById('status').innerText = res.ok ? 'Groups saved.' : 'Error saving groups.';
  } catch(e) { console.error(e); document.getElementById('status').innerText = 'Error saving groups.'; }
}

async function loadGroupsFromEsp() {
  try {
    const res = await fetch('/groups.json');
    if (!res.ok) throw new Error('Failed to fetch groups');
    const data = await res.json();
    raceGroups = Array.isArray(data) ? data : Object.entries(data).map(([name, players]) => ({ name, players }));
  } catch(e) { console.warn(e); document.getElementById('status').innerText = 'Could not load groups.'; }
}

/* ---------------------------
   UI & Helpers
   --------------------------- */
function onGlobalGroupChange(e) {
  currentGroupForTimer = e.detail?.value || 'All';
  const isAll = currentGroupForTimer === 'All';
  document.getElementById('actionRenameGroup').classList.toggle('disabled', isAll);
  document.getElementById('actionDeleteGroup').classList.toggle('disabled', isAll);

  if (!isAll) showCurrentGroup(currentGroupForTimer); else hideCurrentGroup();
  loadPlayersToSelect();

  const values = getSelectablePlayerValues();
  if (values.length) playerChoices.setChoiceByValue(values[0]);
  updateNextButtonState();
}

function setupUIEventListeners() {
  document.getElementById('actionAddGroup').addEventListener('click', () => {
    const name = prompt('Enter new group name:')?.trim();
    if (name) addGroup(name);
  });

  document.getElementById('actionRenameGroup').addEventListener('click', () => {
    const oldName = globalGroupChoices.getValue(true);
    const newName = prompt('Rename group:', oldName);
    if (newName) renameGroup(oldName, newName);
  });

  document.getElementById('actionDeleteGroup').addEventListener('click', () => deleteGroup(globalGroupChoices.getValue(true)));
  document.getElementById('addPlayerBtnManage').addEventListener('click', addPlayerManage);
  document.getElementById('distanceInput').addEventListener('input', saveSettings);
  document.getElementById('sortBtn').addEventListener('click', sortResultsBySpeed);
  document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);
  document.getElementById('startBtn').addEventListener('click', startRaceSequence);
  document.getElementById('nextBtn').addEventListener('click', selectNextPlayer);
  document.getElementById('modalFinishBtn').addEventListener('click', onFinishDetected);
  document.getElementById('modalCancelBtn').addEventListener('click', cancelActiveRace);
  document.getElementById('saveWifiBtn').addEventListener('click', saveWifiCredentials);

  document.addEventListener('keydown', (e) => {
    if (!document.getElementById('timer-tab-pane').classList.contains('show')) return;
    if (e.key.toLowerCase() === 'n') { e.preventDefault(); nextAndStart(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelActiveRace(); }
    else if (e.key === 'Enter' && !stopwatch.running) { e.preventDefault(); startRaceSequence(); }
  });
}

/* ---------------------------
   Theme toggle
   --------------------------- */
function toggleTheme() {
  const html = document.documentElement;
  const newTheme = html.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-bs-theme', newTheme);
  localStorage.setItem('theme', newTheme);
}

/* ---------------------------
   Wi-Fi credentials
   --------------------------- */
function saveWifiCredentials() {
  const ssid = document.getElementById('wifiSSID').value;
  const password = document.getElementById('wifiPassword').value;
  if (!ssid) return alert('Enter SSID');

  fetch('/setWiFi', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ ssid, password }) })
    .then(res => res.ok ? alert('Credentials sent') : Promise.reject('Failed'))
    .catch(err => alert('Error sending Wi-Fi credentials'));
}

/* ---------------------------
   ESP32 IP display
   --------------------------- */
function fetchEsp32Address() {
  const el = document.getElementById('esp32Address');
  if (!el) return;
  el.textContent = window.location.host;
  fetch('/ip').then(r => r.text()).then(ip => el.textContent = ip).catch(() => {});
}

window.onFinishDetected = onFinishDetected;