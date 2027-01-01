
'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const cfg = window.HANDWARS_CONFIG || {};
  const screens = ['home', 'lobby', 'game', 'result', 'setup'];
  const show = name => screens.forEach(s => { $(s).hidden = s !== name; });

  let db, uid, match = null, channel = null, poll = null;
  let myPick = null, pickedAt = 0, busy = false, toastTimer, revealTimer;
  let aiMode = false;
  let aiMatch = null;

  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
  };

  function toast(msg) {
    $('toast').textContent = msg;
    $('toast').classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3000);
  }

  async function rpc(fn, args) {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw error;
    return data;
  }

  async function action(fn) {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (e) { toast(e.message || 'Something went wrong'); }
    busy = false;
  }

  function playerName() {
    const n = $('name').value.trim();
    if (!n) throw new Error('Enter your name');
    store.set('hw_name', n);
    return n;
  }

  // ---------- AI MODE ----------
  async function startAI() {
    const name = playerName();
    if (!db) throw new Error('Game database is not connected.');

    const { data: signs, error } = await db
      .from('hand_signs')
      .select('id, emoji, points')
      .eq('enabled', true)
      .order('sort');

    if (error) throw error;
    if (!signs || signs.length < 2) {
      throw new Error('Game signs could not be loaded.');
    }

    leaveRoom();
    match = null;
    myPick = null;
    aiMode = true;

    const userBatsFirst = Math.random() < 0.5;

    aiMatch = {
      name, signs, innings: 1, ball: 1,
      userBatting: userBatsFirst,
      userScore: 0, computerScore: 0,
      firstScore: 0, target: null, finished: false
    };

    resetArena();
    renderAISigns();
    renderAIGame();
    show('game');

    toast(userBatsFirst ? 'Toss won! You are batting.' : 'Computer bats first!');
  }

  function renderAISigns() {
    $('signs').replaceChildren(...aiMatch.signs.map(s => {
      const b = document.createElement('button');
      b.className = 'sign';
      b.dataset.id = s.id;
      b.setAttribute('aria-label', `${s.emoji} ${s.points} points`);

      const e = document.createElement('span');
      e.textContent = s.emoji;
      b.append(e, String(s.points));
      b.onclick = () => aiPick(s.id);
      return b;
    }));
  }

  function renderAIGame() {
    const m = aiMatch;
    if (!m) return;

    $('inningsLabel').textContent = `AI MATCH · Innings ${m.innings} · Ball ${m.ball}`;
    $('meName').textContent = m.name + ' (you)';
    $('oppName').textContent = 'Computer 🤖';
    $('meScore').textContent = m.userScore;
    $('oppScore').textContent = m.computerScore;
    $('meRole').textContent = m.userBatting ? '🏏 Batting' : '🔴 Bowling';
    $('oppRole').textContent = m.userBatting ? '🔴 Bowling' : '🏏 Batting';

    $('meSide').classList.toggle('batting', m.userBatting);
    $('oppSide').classList.toggle('batting', !m.userBatting);

    const battingScore = m.userBatting ? m.userScore : m.computerScore;
    $('target').textContent = m.target
      ? `Target ${m.target} · ${Math.max(0, m.target - battingScore)} more needed`
      : 'First innings';

    $('status').textContent = m.finished ? 'Match finished' : 'Choose your hand sign!';
    $('claimBtn').hidden = true;

    document.querySelectorAll('.sign').forEach(b => {
      b.disabled = m.finished;
      b.classList.remove('picked');
    });
  }

  function aiSign(id) {
    return aiMatch.signs.find(s => s.id === id);
  }

  function aiPick(id) {
    if (!aiMode || !aiMatch || aiMatch.finished || busy) return;

    const m = aiMatch;
    const userSign = aiSign(id);
    if (!userSign) return;

    busy = true;

    document.querySelectorAll('.sign').forEach(b => {
      b.disabled = true;
      b.classList.toggle('picked', b.dataset.id === id);
    });

    const computerSign = m.signs[Math.floor(Math.random() * m.signs.length)];
    const battingSign = m.userBatting ? userSign : computerSign;
    const bowlingSign = m.userBatting ? computerSign : userSign;

    resetArena();
    $('myHand').textContent = userSign.emoji;
    $('oppHand').textContent = computerSign.emoji;

    void $('arena').offsetWidth;
    $('arena').classList.add('reveal');

    const out = battingSign.id === bowlingSign.id;
    let points = 0;

    if (!out) {
      points = battingSign.points;
      if (m.userBatting) m.userScore += points;
      else m.computerScore += points;
    }

    const batterName = m.userBatting ? 'You' : 'Computer';
    $('verdict').textContent = out
      ? `${batterName} is OUT!`
      : `${batterName} +${points}`;

    if (out) $('arena').classList.add('out');
    if (navigator.vibrate) navigator.vibrate(out ? [120, 60, 120] : 40);

    renderAIGame();

    const currentScore = m.userBatting ? m.userScore : m.computerScore;

    if (m.innings === 2 && m.target && currentScore >= m.target) {
      finishAI();
      return;
    }

    if (out) {
      if (m.innings === 1) {
        m.firstScore = m.userBatting ? m.userScore : m.computerScore;
        m.innings = 2;
        m.userBatting = !m.userBatting;
        m.target = m.firstScore + 1;
        m.ball = 1;

        $('status').textContent = 'First innings over! Roles swapped.';
        toast('Innings over! Second innings starts.');
        renderAIGame();
        busy = false;
        return;
      }

      finishAI();
      return;
    }

    m.ball++;
    $('status').textContent = 'Choose your next sign!';
    renderAIGame();
    busy = false;
  }

  function finishAI() {
    const m = aiMatch;
    if (!m || m.finished) return;

    m.finished = true;
    busy = false;

    const won = m.userScore > m.computerScore;
    const tie = m.userScore === m.computerScore;

    $('trophy').textContent = tie ? '🤝' : won ? '🏆' : '🛡️';
    $('resultTitle').textContent = tie ? "It's a tie!" : won ? 'Victory!' : 'Computer wins!';
    $('resultText').textContent = tie
      ? 'Both players scored equally.'
      : won ? 'You ruled the pitch!' : 'The computer won this match. Try again!';

    $('finalScore').textContent =
      `${m.name}: ${m.userScore}  :  ${m.computerScore} : Computer`;

    show('result');

    if (won) {
      for (let i = 0; i < 60; i++) {
        const p = document.createElement('i');
        p.style.left = Math.random() * 100 + 'vw';
        p.style.animationDelay = Math.random() * .8 + 's';
        $('confetti').append(p);
        setTimeout(() => p.remove(), 3600);
      }
    }
  }

  // ---------- LIVE CONNECTION ----------
  function enter(row) {
    aiMode = false;
    aiMatch = null;
    leaveRoom();
    store.set('hw_match', row.id);
    match = null;
    apply(row);

    if (!['waiting', 'playing'].includes(row.status)) return;

    channel = db.channel('match-' + row.id)
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'matches', filter: 'id=eq.' + row.id },
        p => apply(p.new))
      .subscribe(status => {
        if (status === 'SUBSCRIBED') refresh();
      });

    poll = setInterval(() => { refresh(); updateClaim(); }, 4000);
  }

  function leaveRoom() {
    if (channel && db) db.removeChannel(channel);
    clearInterval(poll);
    channel = poll = null;
  }

  async function refresh() {
    if (!match || aiMode) return;
    const id = match.id;
    const { data } = await db.from('matches').select('*').eq('id', id).maybeSingle();
    if (data && match && match.id === id) apply(data);
  }

  // ---------- ONLINE 1v1 ----------
  function apply(row) {
    if (match && (row.id !== match.id || row.version <= match.version)) return;

    const prev = match;
    match = row;
    const newBall = prev && row.last_ball &&
      row.last_ball.ball !== (prev.last_ball || {}).ball;

    if (!prev || prev.ball !== row.ball) {
      myPick = null;
      pickedAt = 0;
    }

    if (row.status === 'waiting') {
      $('roomCode').textContent = row.code;
      show('lobby');
      return;
    }

    if (row.status === 'cancelled') {
      goHome();
      return;
    }

    const starting = !prev || prev.status === 'waiting';

    if (starting) {
      buildSigns();
      resetArena();

      if (row.status === 'playing') {
        show('game');
        toast(row.batter_id === uid ? 'You are batting' : 'You are bowling');
      }
    }

    renderGame();

    if (starting && row.status === 'playing') restorePick();
    if (newBall) reveal(row);

    if (row.status === 'finished') {
      leaveRoom();
      clearTimeout(revealTimer);
      if (newBall) revealTimer = setTimeout(showResult, 1800);
      else showResult();
    }
  }

  async function restorePick() {
    const id = match.id, ball = match.ball;
    const sign = await rpc('my_pick', { p_match: id }).catch(() => null);

    if (sign && !myPick && match && match.id === id && match.ball === ball) {
      myPick = sign;
      pickedAt = Date.now();
      renderGame();
    }
  }

  const amHost = () => match.host_id === uid;
  const signById = id => match.signs.find(s => s.id === id);

  function renderGame() {
    const m = match, host = amHost();
    const batting = m.batter_id === uid;

    $('inningsLabel').textContent = `Innings ${m.innings} · Ball ${m.ball}`;
    $('meName').textContent = (host ? m.host_name : m.guest_name) + ' (you)';
    $('oppName').textContent = host ? m.guest_name : m.host_name;
    $('meScore').textContent = host ? m.host_score : m.guest_score;
    $('oppScore').textContent = host ? m.guest_score : m.host_score;
    $('meRole').textContent = batting ? '🏏 Batting' : '🔴 Bowling';
    $('oppRole').textContent = batting ? '🔴 Bowling' : '🏏 Batting';

    $('meSide').classList.toggle('batting', batting);
    $('oppSide').classList.toggle('batting', !batting);

    const batScore = m.batter_id === m.host_id ? m.host_score : m.guest_score;

    $('target').textContent = m.target
      ? `Target ${m.target} · ${Math.max(0, m.target - batScore)} more needed`
      : '';

    const oppReady = host ? m.guest_ready : m.host_ready;

    $('status').textContent = m.status !== 'playing' ? 'Match over'
      : myPick ? 'Locked in. Waiting for opponent…'
      : oppReady ? 'Opponent has picked. Your turn!' : 'Pick your sign';

    document.querySelectorAll('.sign').forEach(b => {
      b.disabled = !!myPick || m.status !== 'playing';
      b.classList.toggle('picked', b.dataset.id === myPick);
    });

    if (myPick) {
      resetArena();
      $('myHand').textContent = signById(myPick).emoji;
      $('arena').classList.add('shaking');
    }

    updateClaim();
  }

  function updateClaim() {
    $('claimBtn').hidden = !(match && !aiMode &&
      match.status === 'playing' && myPick &&
      Date.now() - pickedAt > 61000);
  }

  function resetArena() {
    $('arena').className = 'arena';
    $('myHand').textContent = $('oppHand').textContent = '✊';
    $('verdict').textContent = '';
  }

  function reveal(row) {
    const b = row.last_ball, host = amHost();
    resetArena();
    void $('arena').offsetWidth;

    $('myHand').textContent = signById(host ? b.host : b.guest).emoji;
    $('oppHand').textContent = signById(host ? b.guest : b.host).emoji;

    $('arena').classList.add('reveal');
    if (b.out) $('arena').classList.add('out');

    const mine = b.batter === uid;
    const other = host ? row.guest_name : row.host_name;

    $('verdict').textContent = b.out
      ? (mine ? 'You are OUT!' : `${other} is OUT!`)
      : `${mine ? 'You' : other} +${b.points}`;

    if (b.out && b.innings === 1) toast('Innings over. Swap roles!');
    if (navigator.vibrate) navigator.vibrate(b.out ? [120, 60, 120] : 40);
  }

  function buildSigns() {
    $('signs').replaceChildren(...match.signs.map(s => {
      const b = document.createElement('button');
      b.className = 'sign';
      b.dataset.id = s.id;
      b.setAttribute('aria-label', `${s.emoji} ${s.points} points`);

      const e = document.createElement('span');
      e.textContent = s.emoji;
      b.append(e, String(s.points));
      b.onclick = () => pick(s.id);
      return b;
    }));
  }

  function pick(sign) {
    if (myPick || busy || aiMode) return;

    action(async () => {
      const id = match.id, ball = match.ball;
      myPick = sign;
      pickedAt = Date.now();
      renderGame();

      try {
        const row = await rpc('submit_pick', {
          p_match: id, p_sign: sign, p_ball: ball
        });

        if (match && match.id === id) apply(row);
      } catch (e) {
        if (match && match.ball === ball) {
          myPick = null;
          resetArena();
          renderGame();
        }
        refresh();
        throw e;
      }
    });
  }

  function showResult() {
    const m = match, host = amHost();
    const tie = !m.winner_id, won = m.winner_id === uid;

    $('trophy').textContent = tie ? '🤝' : won ? '🏆' : '🛡️';
    $('resultTitle').textContent = tie ? "It's a tie" : won ? 'Victory!' : 'Defeat';

    $('resultText').textContent =
      m.end_reason === 'forfeit'
        ? (won ? 'Your opponent left the match.' : 'You forfeited.')
        : m.end_reason === 'timeout'
          ? (won ? 'Your opponent ran out of time.' : 'You ran out of time.')
          : tie ? 'Scores are level.'
            : won ? 'You rule the pitch.' : 'Win it back next match.';

    $('finalScore').textContent = host
      ? `${m.host_score} : ${m.guest_score}`
      : `${m.guest_score} : ${m.host_score}`;

    store.set('hw_match', null);
    show('result');

    if (won) {
      for (let i = 0; i < 60; i++) {
        const p = document.createElement('i');
        p.style.left = Math.random() * 100 + 'vw';
        p.style.animationDelay = Math.random() * .8 + 's';
        $('confetti').append(p);
        setTimeout(() => p.remove(), 3600);
      }
    }
  }

  function goHome() {
    leaveRoom();
    clearTimeout(revealTimer);
    match = null;
    aiMatch = null;
    aiMode = false;
    myPick = null;
    busy = false;
    store.set('hw_match', null);
    show('home');
  }

  // ---------- BUTTONS ----------
  $('aiBtn').onclick = () => action(startAI);

  $('createBtn').onclick = () => action(async () =>
    enter(await rpc('create_match', { p_name: playerName() })));

  $('joinBtn').onclick = () => action(async () => {
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 6) throw new Error('Room codes have 6 characters');
    enter(await rpc('join_match', {
      p_code: code, p_name: playerName()
    }));
  });

  $('shareBtn').onclick = async () => {
    const url = `${location.origin}${location.pathname}?room=${match.code}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'HAND WARS',
          text: 'Play me! Room ' + match.code,
          url
        });
      } else {
        await navigator.clipboard.writeText(url);
        toast('Invite link copied');
      }
    } catch (e) {
      if (e.name !== 'AbortError') toast('Share the room code: ' + match.code);
    }
  };

  $('cancelBtn').onclick = () => action(async () => {
    const row = await rpc('leave_match', { p_match: match.id });
    if (row.status === 'cancelled') goHome();
    else apply(row);
  });

  $('leaveBtn').onclick = () => {
    if (aiMode) {
      if (!confirm('Leave this AI match?')) return;
      goHome();
      return;
    }

    if (!confirm('Forfeit this match? Your opponent wins.')) return;

    action(async () =>
      apply(await rpc('leave_match', { p_match: match.id })));
  };

  $('claimBtn').onclick = () => action(async () =>
    apply(await rpc('claim_timeout', { p_match: match.id })));

  $('homeBtn').onclick = goHome;

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !aiMode) refresh();
  });

  // ---------- START ----------
  async function start() {
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_PUBLISHABLE_KEY) {
      return show('setup');
    }

    try {
      if (!window.supabase) {
        throw new Error('Could not load Supabase. Check your internet.');
      }

      db = window.supabase.createClient(
        cfg.SUPABASE_URL,
        cfg.SUPABASE_PUBLISHABLE_KEY
      );

      let { data: { session } } = await db.auth.getSession();

      if (!session) {
        const { data, error } = await db.auth.signInAnonymously();
        if (error) throw error;
        session = data.session;
      }

      uid = session.user.id;

      // Share the existing Supabase connection with team.js.
      window.HANDWARS = {
        db: db,
        get uid() {
          return uid;
        }
      };

      window.dispatchEvent(new Event('handwars:ready'));

      $('name').value = store.get('hw_name') || '';

      const room = new URLSearchParams(location.search).get('room');
      if (room) $('code').value = room.slice(0, 6).toUpperCase();

      const saved = store.get('hw_match');

      if (saved) {
        const { data } = await db.from('matches')
          .select('*')
          .eq('id', saved)
          .maybeSingle();

        const sameRoom = !room || (data && data.code === room.toUpperCase());

        if (data && sameRoom &&
            ['waiting', 'playing'].includes(data.status)) {
          return enter(data);
        }
      }

      show('home');
    } catch (e) {
      $('setupText').textContent = 'Could not connect: ' + e.message;
      show('setup');
    }
  }

  start();
})();
