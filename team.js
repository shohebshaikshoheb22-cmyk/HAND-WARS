'use strict';

(() => {
  const $ = id => document.getElementById(id);

  let db = null;
  let uid = null;
  let teamMatch = null;
  let players = [];
  let pollTimer = null;
  let busy = false;
  let previousBall = 0;

  const rpc = async (name, args) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw error;
    return data;
  };

  function toast(message) {
    const el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 3000);
  }

  function showScreen(id) {
    document.querySelectorAll('.screen').forEach(el => {
      el.hidden = el.id !== id;
    });
  }

  function makeScreen(id, html) {
    let el = $(id);
    if (!el) {
      el = document.createElement('section');
      el.id = id;
      el.className = 'screen';
      el.hidden = true;
      $('app').append(el);
    }
    el.innerHTML = html;
    return el;
  }

  function addHomeButtons() {
    if ($('teamOptions')) return;

    const card = document.querySelector('#home .card');
    if (!card) return;

    const section = document.createElement('div');
    section.id = 'teamOptions';
    section.innerHTML = `
      <div class="or"><span>TEAM MULTIPLAYER</span></div>
      <button id="teamCreate" class="btn gold">
        🏏 Create 2v2 Team Match
      </button>
      <div class="or"><span>or join a team</span></div>
      <div class="row">
        <input id="teamCode" maxlength="6"
          placeholder="TEAM CODE" aria-label="Team room code">
        <button id="teamJoin" class="btn">Join 2v2</button>
      </div>
    `;
    card.append(section);

    $('teamCreate').onclick = createTeam;
    $('teamJoin').onclick = joinTeam;
  }

  function buildScreens() {
    makeScreen('teamLobby', `
      <div class="card center">
        <p class="eyebrow">2v2 TEAM ROOM</p>
        <div id="teamRoomCode" class="code"></div>
        <button id="teamShare" class="btn gold">Invite teammates</button>
        <div id="teamPlayers" class="team-players"></div>
        <p id="teamWaiting" class="waiting">Waiting for four players...</p>
        <button id="teamCancel" class="btn ghost">Cancel</button>
      </div>
    `);

    makeScreen('teamGame', `
      <div class="topbar">
        <span id="teamInnings" class="eyebrow"></span>
        <button id="teamLeave" class="link">Leave</button>
      </div>

      <div class="card center">
        <p class="eyebrow">TEAM SCORE</p>
        <div class="scoreboard">
          <div class="side">
            <span>TEAM 1</span>
            <strong id="team1Score">0</strong>
            <em id="team1Role"></em>
          </div>
          <span class="vs">VS</span>
          <div class="side">
            <span>TEAM 2</span>
            <strong id="team2Score">0</strong>
            <em id="team2Role"></em>
          </div>
        </div>
        <p id="teamTarget" class="target"></p>
        <div id="teamPlayerNames"></div>
        <p id="teamStatus" class="status"></p>
        <div id="teamSigns" class="signs"></div>
      </div>
    `);

    makeScreen('teamResult', `
      <div class="card center">
        <div class="trophy">🏆</div>
        <h2 id="teamResultTitle">Match finished</h2>
        <p id="teamResultText"></p>
        <div id="teamFinalScore" class="final"></div>
        <button id="teamHome" class="btn gold">Home</button>
      </div>
    `);

    $('teamShare').onclick = shareTeam;
    $('teamCancel').onclick = cancelTeam;
    $('teamLeave').onclick = leaveTeam;
    $('teamHome').onclick = goHome;
  }

  async function createTeam() {
    if (busy) return;
    busy = true;

    try {
      const name = $('name').value.trim();
      if (!name) throw new Error('Enter your name first.');

      localStorage.setItem('hw_name', name);

      const row = await rpc('create_team_match', {
        p_name: name
      });

      await enterTeam(row.id);
      toast('Team room created!');
    } catch (error) {
      toast(error.message);
    }

    busy = false;
  }

  async function joinTeam() {
    if (busy) return;
    busy = true;

    try {
      const name = $('name').value.trim();
      const code = $('teamCode').value.trim().toUpperCase();

      if (!name) throw new Error('Enter your name first.');
      if (code.length !== 6) throw new Error('Enter a 6-character team code.');

      localStorage.setItem('hw_name', name);

      const row = await rpc('join_team_match', {
        p_code: code,
        p_name: name
      });

      await enterTeam(row.id);
    } catch (error) {
      toast(error.message);
    }

    busy = false;
  }

  async function enterTeam(id) {
    teamMatch = { id };
    previousBall = 0;
    await refreshTeam();

    clearInterval(pollTimer);
    pollTimer = setInterval(refreshTeam, 2500);
  }

  async function refreshTeam() {
    if (!teamMatch || !db) return;

    try {
      const state = await rpc('get_team_state', {
        p_match: teamMatch.id
      });

      if (!state || !state.match) {
        throw new Error('Could not load team match.');
      }

      teamMatch = state.match;
      players = state.players || [];

      renderTeam();

      if (teamMatch.status === 'finished') {
        clearInterval(pollTimer);
        showTeamResult();
      }
    } catch (error) {
      console.error('Team refresh:', error);
    }
  }

  function playerLabel(player) {
    return `${player.player_name} · Seat ${player.seat}`;
  }

  function renderPlayers() {
    const el = $('teamPlayers');
    if (!el) return;

    el.replaceChildren();

    for (let seat = 1; seat <= 4; seat++) {
      const player = players.find(p => Number(p.seat) === seat);
      const line = document.createElement('p');

      line.textContent = player
        ? `${seat <= 2 ? 'TEAM 1' : 'TEAM 2'} — ${playerLabel(player)}`
        : `${seat <= 2 ? 'TEAM 1' : 'TEAM 2'} — Waiting for player...`;

      el.append(line);
    }
  }

  function renderTeam() {
    if (!teamMatch) return;

    if (teamMatch.status === 'waiting') {
      $('teamRoomCode').textContent = teamMatch.code;
      renderPlayers();
      $('teamWaiting').textContent =
        `${players.length}/4 players joined. Waiting for players...`;
      showScreen('teamLobby');
      return;
    }

    if (teamMatch.status !== 'playing') return;

    showScreen('teamGame');

    const m = teamMatch;
    const batting = Number(m.batting_team);

    $('teamInnings').textContent =
      `2v2 MATCH · INNINGS ${m.innings} · BALL ${m.ball}`;

    $('team1Score').textContent = m.team1_score;
    $('team2Score').textContent = m.team2_score;

    $('team1Role').textContent =
      batting === 1 ? '🏏 Batting' : '🔴 Bowling';

    $('team2Role').textContent =
      batting === 2 ? '🏏 Batting' : '🔴 Bowling';

    $('teamTarget').textContent = m.target
      ? `Target: ${m.target}`
      : 'First innings';

    $('teamPlayerNames').textContent = players
      .sort((a, b) => a.seat - b.seat)
      .map(p => `${p.player_name} (${p.team_no === 1 ? 'Team 1' : 'Team 2'})`)
      .join(' · ');

    const isBatter = m.current_batter_id === uid;
    const isBowler = m.current_bowler_id === uid;

    $('teamStatus').textContent =
      isBatter ? '🏏 Your turn to bat — choose a sign.'
      : isBowler ? '🔴 Your turn to bowl — choose a sign.'
      : 'Waiting for the current batter and bowler...';

    renderSigns(isBatter || isBowler);
  }

  function renderSigns(canPick) {
    const el = $('teamSigns');
    if (!el) return;

    el.replaceChildren();

    const signs = teamMatch.signs || [];

    signs.forEach(sign => {
      const button = document.createElement('button');
      button.className = 'sign';
      button.disabled = !canPick || busy;

      const emoji = document.createElement('span');
      emoji.textContent = sign.emoji;

      button.append(emoji, String(sign.points));
      button.onclick = () => submitPick(sign.id);

      el.append(button);
    });
  }

  async function submitPick(signId) {
    if (busy || !teamMatch || teamMatch.status !== 'playing') return;

    const m = teamMatch;
    const isPlayer = m.current_batter_id === uid ||
                     m.current_bowler_id === uid;

    if (!isPlayer) {
      toast('It is not your turn.');
      return;
    }

    busy = true;
    renderSigns(false);

    try {
      await rpc('submit_team_pick', {
        p_match: m.id,
        p_sign: String(signId),
        p_ball: m.ball
      });

      await refreshTeam();
    } catch (error) {
      toast(error.message);
      await refreshTeam();
    }

    busy = false;

    if (teamMatch && teamMatch.status === 'playing') {
      renderTeam();
    }
  }

  async function shareTeam() {
    if (!teamMatch) return;

    const url = `${location.origin}${location.pathname}?team=${teamMatch.code}`;

    try {
      if (navigator.share) {
        await navigator.share({
          title: 'HAND WARS 2v2',
          text: 'Join my team match!',
          url
        });
      } else {
        await navigator.clipboard.writeText(url);
        toast('Team invite link copied!');
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        toast('Share code: ' + teamMatch.code);
      }
    }
  }

  async function cancelTeam() {
    if (!teamMatch) return;
    toast('To leave this room, use Leave.');
    goHome();
  }

  function leaveTeam() {
    if (!confirm('Leave this team match?')) return;
    goHome();
  }

  function showTeamResult() {
    const m = teamMatch;
    if (!m) return;

    const winner = Number(m.winner_team || 0);

    $('teamResultTitle').textContent = winner
      ? `TEAM ${winner} WINS!`
      : "It's a tie!";

    $('teamResultText').textContent = m.end_reason || 'Match completed.';
    $('teamFinalScore').textContent =
      `Team 1: ${m.team1_score}  :  ${m.team2_score} : Team 2`;

    showScreen('teamResult');
  }

  function goHome() {
    clearInterval(pollTimer);
    pollTimer = null;
    teamMatch = null;
    players = [];
    showScreen('home');
  }

  function initialize() {
    if (!window.HANDWARS || !window.HANDWARS.db) return;

    db = window.HANDWARS.db;
    uid = window.HANDWARS.uid;

    buildScreens();
    addHomeButtons();

    const params = new URLSearchParams(location.search);
    const code = params.get('team');

    if (code) {
      $('teamCode').value = code.toUpperCase().slice(0, 6);
    }
  }

  window.addEventListener('handwars:ready', initialize);

  if (window.HANDWARS && window.HANDWARS.db) {
    initialize();
  }
})();
