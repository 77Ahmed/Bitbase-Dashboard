const { JSDOM } = require('jsdom');

const BASE = 'http://localhost:3000';
const results = [];
function record(label, ok, extra){ results.push([label, ok ? 'OK' : ('FAIL: ' + extra)]); }
async function tryAsync(label, fn){
  try{ await fn(); record(label, true); }
  catch(e){ record(label, false, e.message); }
}

function wait(ms){ return new Promise(r=>setTimeout(r,ms)); }
// Polls until check() is true (up to ms), for steps whose speed depends on the PC (bcrypt).
async function waitFor(check, ms){ const end = Date.now() + (ms || 5000); while(Date.now() < end){ if(check()) return; await wait(100); } }

async function freshWindow(){
  const html = await (await fetch(BASE + '/')).text();
  const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: BASE + '/' });
  let cookieJar = '';
  dom.window.fetch = async (url, opts) => {
    const fullUrl = typeof url === 'string' && url.startsWith('/') ? BASE + url : url;
    const finalOpts = Object.assign({}, opts, { headers: Object.assign({}, opts && opts.headers, cookieJar ? { Cookie: cookieJar } : {}) });
    const res = await fetch(fullUrl, finalOpts);
    const sc = res.headers.get('set-cookie');
    if(sc) cookieJar = sc.split(';')[0];
    return res;
  };
  await wait(500); // let external <script src> load + boot's fetchState()+render() settle
  return dom.window;
}

function html(w){ return w.document.getElementById('root').innerHTML; }
function submit(w, fieldId){ w.document.getElementById(fieldId).closest('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})); }

(async () => {
  // ---------- 1. Fresh boot shows Setup ----------
  let w = await freshWindow();
  await tryAsync('fresh boot shows Setup screen', async () => {
    if(!html(w).includes('Create Admin account')) throw new Error('expected Setup screen, got: ' + html(w).slice(0,200));
  });

  // ---------- 2. Complete setup through the real UI ----------
  await tryAsync('complete Setup through the real form', async () => {
    w.document.getElementById('setupCommunity').value = 'Rangers Community';
    w.document.getElementById('setupDisplayName').value = 'Sam Admin';
    w.document.getElementById('setupUsername').value = 'admin';
    w.document.getElementById('setupPassword').value = 'admin123456';
    w.document.getElementById('setupPassword2').value = 'admin123456';
    submit(w, 'setupCommunity');
    await wait(400);
    if(!html(w).includes('Welcome, Sam Admin')) throw new Error('did not land on admin dashboard: ' + html(w).slice(0,300));
  });

  // ---------- 3. Second browser: setup screen should be gone now ----------
  await tryAsync('a second fresh browser sees Login, not Setup (admin now exists)', async () => {
    const w2 = await freshWindow();
    if(html(w2).includes('Create Admin account')) throw new Error('setup should not reappear');
    if(!html(w2).includes('Log in')) throw new Error('expected login screen');
  });

  // ---------- 4. Admin creates a moderator through the real UI ----------
  await tryAsync('admin creates moderator "john" via the real modal', async () => {
    w.goto('moderators');
    await wait(50);
    w.openModeratorModal(null);
    await wait(50);
    w.document.getElementById('modDisplayName').value = 'John Carter';
    w.document.getElementById('modUsername').value = 'john';
    w.document.getElementById('modPassword').value = 'mod123456';
    submit(w, 'modDisplayName');
    await wait(400);
    if(!html(w).includes('John Carter')) throw new Error('john not visible in moderators list');
  });

  // ---------- 5. Admin creates a member assigned to john ----------
  await tryAsync('admin creates member "lisa" assigned to john', async () => {
    w.goto('members');
    await wait(50);
    w.openMemberModal(null);
    await wait(50);
    w.document.getElementById('mDisplayName').value = 'Lisa Novak';
    w.document.getElementById('mUsername').value = 'lisa';
    w.document.getElementById('mPassword').value = 'user123456';
    w.document.getElementById('mX').value = 'lisanovak';
    const johnId = w.getUserByUsername('john').id;
    w.document.getElementById('mModerator').value = johnId;
    submit(w, 'mDisplayName');
    await wait(400);
    if(!html(w).includes('Lisa Novak')) throw new Error('lisa not visible in members list');
    const lisa = w.getUserByUsername('lisa');
    if(lisa.moderatorId !== johnId) throw new Error('lisa not assigned to john');
  });

  // create a second moderator + member for scope tests
  await tryAsync('admin creates moderator "maya" and member "hamza"', async () => {
    w.goto('moderators'); await wait(50);
    w.openModeratorModal(null); await wait(50);
    w.document.getElementById('modDisplayName').value = 'Maya Lopez';
    w.document.getElementById('modUsername').value = 'maya';
    w.document.getElementById('modPassword').value = 'mod123456';
    submit(w, 'modDisplayName');
    await wait(400);

    w.goto('members'); await wait(50);
    w.openMemberModal(null); await wait(50);
    w.document.getElementById('mDisplayName').value = 'Hamza Iqbal';
    w.document.getElementById('mUsername').value = 'hamza';
    w.document.getElementById('mPassword').value = 'user123456';
    const mayaId = w.getUserByUsername('maya').id;
    w.document.getElementById('mModerator').value = mayaId;
    submit(w, 'mDisplayName');
    await wait(400);
    if(w.getUserByUsername('hamza').moderatorId !== mayaId) throw new Error('hamza not assigned to maya');
  });

  // ---------- 6. Set daily activity via the "posts" mode, through the modal ----------
  await tryAsync('admin sets lisa activity via Set Activity modal (posts mode)', async () => {
    const lisaId = w.getUserByUsername('lisa').id;
    w.openSetPercentModal(lisaId);
    await wait(50);
    w.document.getElementById('spPosts').value = '10';
    submit(w, 'spPosts');
    await wait(400);
    const today = w.dateStr(0);
    const rec = w.getRecord(lisaId, today);
    if(!rec || rec.posts !== 10) throw new Error('lisa activity not saved: ' + JSON.stringify(rec));
  });

  // ---------- 7. Manual percentage override requires a reason ----------
  await tryAsync('manual percentage override without reason is rejected', async () => {
    const hamzaId = w.getUserByUsername('hamza').id;
    w.openSetPercentModal(hamzaId);
    await wait(50);
    w.document.querySelector('input[name="spMode"][value="percent"]').checked = true;
    w.toggleEntryMode('sp','percent');
    w.document.getElementById('spPercent').value = '70';
    w.document.getElementById('spReason').value = '';
    submit(w, 'spPercent');
    await wait(300);
    const rec = w.getRecord(hamzaId, w.dateStr(0));
    if(rec) throw new Error('should have been rejected client-side (no server call made), but a record exists');
  });

  await tryAsync('manual percentage override with a reason is accepted', async () => {
    const hamzaId = w.getUserByUsername('hamza').id;
    w.openSetPercentModal(hamzaId);
    await wait(50);
    w.document.querySelector('input[name="spMode"][value="percent"]').checked = true;
    w.toggleEntryMode('sp','percent');
    w.document.getElementById('spPercent').value = '70';
    w.document.getElementById('spReason').value = 'Assigned target';
    submit(w, 'spPercent');
    await wait(400);
    const rec = w.getRecord(hamzaId, w.dateStr(0));
    if(!rec || rec.manualPercentage !== 70) throw new Error('hamza manual % not saved: ' + JSON.stringify(rec));
  });

  // ---------- 8. Daily-activity CSV import (repost_percentage format) through the real UI ----------
  await tryAsync('daily activity CSV import via the real UI (repost_percentage format)', async () => {
    w.goto('imports'); await wait(50);
    const csv = "username,total_posts,video_posts,community_pool_total,pool_excluding_own_posts,total_reposts,quality_reposts,old_post_reposts,outside_community_reposts,repost_percentage\n"
      + "lisa,10,10,15,5,3,1,0,2,12.5\n"
      + "unknownperson,4,4,15,11,82,3,0,79,60.0";
    const file = new w.File([csv], 'daily.csv', { type: 'text/csv' });
    const input = w.document.querySelector('input[type=file][onchange^="handleCsvFile"]');
    if(!input) throw new Error('daily CSV file input not found on the imports page');
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    await wait(400);
    const previewHtml = w.document.getElementById('importPreviewWrap').innerHTML;
    if(!previewHtml.includes('notfound')) throw new Error('expected an unknownperson notfound row in preview: ' + previewHtml.slice(0,300));
    w.confirmImport();
    await wait(400);
    const lisaId = w.getUserByUsername('lisa').id;
    const rec = w.getRecord(lisaId, w.dateStr(0));
    if(!rec || rec.manualPercentage !== 12.5) throw new Error('lisa repost_percentage not applied: ' + JSON.stringify(rec));
  });

  // ---------- 9. Member CSV import through the real UI ----------
  await tryAsync('member CSV import via the real UI (create + moderator scoping)', async () => {
    w.goto('imports'); await wait(50);
    w.state.ui.params.importTab = 'members';
    w.render();
    await wait(50);
    const csv = "username,display_name,x_username,password\nbrandnew,Brand New Person,brandnewx,pass123456";
    const file = new w.File([csv], 'members.csv', { type: 'text/csv' });
    const input = w.document.querySelector('input[type=file][onchange^="handleMemberCsvFile"]');
    if(!input) throw new Error('member CSV file input not found');
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    await wait(400);
    const previewHtml = w.document.getElementById('memberImportPreviewWrap').innerHTML;
    if(!previewHtml.includes('create')) throw new Error('expected a create row: ' + previewHtml.slice(0,300));
    w.confirmMemberImport();
    await wait(400);
    const created = w.getUserByUsername('brandnew');
    if(!created) throw new Error('brandnew member was not created');
  });

  // ---------- 10. Moderator deactivation requires reassignment ----------
  await tryAsync('deactivating a moderator with members prompts reassignment, then completes it', async () => {
    w.goto('moderators'); await wait(50);
    const mayaId = w.getUserByUsername('maya').id;
    await w.deactivateModerator(mayaId);
    await wait(300);
    const modalHtml = w.document.getElementById('modalRoot').innerHTML;
    if(!modalHtml.includes('Reassign')) throw new Error('expected reassignment modal: ' + modalHtml.slice(0,300));
    const johnId = w.getUserByUsername('john').id;
    w.document.getElementById('reassignTarget').value = johnId;
    await w.confirmReassignAndDeactivate(mayaId);
    await wait(400);
    const hamza = w.getUserByUsername('hamza');
    if(hamza.moderatorId !== johnId) throw new Error('hamza should have been reassigned to john');
    if(w.getUserByUsername('maya').status !== 'inactive') throw new Error('maya should be inactive now');
  });

  // ---------- 11. Log out, log in as john (moderator), verify scoping ----------
  await tryAsync('john (moderator) logs in and sees only his own members', async () => {
    await w.logout();
    await wait(300);
    w.document.getElementById('loginUsername').value = 'john';
    w.document.getElementById('loginPassword').value = 'mod123456';
    submit(w, 'loginUsername');
    await wait(400);
    if(!html(w).includes('Welcome, John Carter')) throw new Error('john did not land on his dashboard: ' + html(w).slice(0,300));
    const scope = w.scopeForCurrentUser();
    if(!scope.includes(w.getUserByUsername('lisa').id)) throw new Error('john should see lisa');
    if(!scope.includes(w.getUserByUsername('hamza').id)) throw new Error('john should see hamza (reassigned earlier)');
  });

  await tryAsync('moderators page is not available to a moderator', async () => {
    w.goto('moderators');
    await wait(50);
    if(!html(w).includes('Not available')) throw new Error('john should not see the moderators admin page');
  });

  // ---------- 12. Member login sees only their own dashboard ----------
  await tryAsync('member (lisa) logs in and only sees her own data', async () => {
    await w.logout();
    await wait(300);
    w.document.getElementById('loginUsername').value = 'lisa';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    if(!html(w).includes('Welcome, Lisa Novak')) throw new Error('lisa did not land on her dashboard: ' + html(w).slice(0,300));
    if(w.document.querySelector('.nav-item[onclick*="members"]')) throw new Error('member should not have a Members nav item');
  });

  // ---------- 13. Assigned percentage on member creation/editing ----------
  await tryAsync('admin sets assigned % when creating a member, validated 10-100', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);

    w.goto('members'); await wait(50);
    w.openMemberModal(null); await wait(50);
    w.document.getElementById('mDisplayName').value = 'Tanvir Shah';
    w.document.getElementById('mUsername').value = 'tanvir';
    w.document.getElementById('mPassword').value = 'user123456';
    w.document.getElementById('mAssignedPct').value = '80';
    submit(w, 'mDisplayName');
    await wait(400);
    const tanvir = w.getUserByUsername('tanvir');
    if(!tanvir || tanvir.assignedPercentage !== 80) throw new Error('assignedPercentage not saved: ' + JSON.stringify(tanvir));
  });

  await tryAsync('server rejects assigned % outside 10-100 even if client validation is bypassed', async () => {
    let blocked = false;
    try{
      await w.apiSend('POST', '/users', { role:'member', username:'badpct', password:'user123456', displayName:'Bad Pct', assignedPercentage: 5 });
    }catch(err){ blocked = (err.data && err.data.error && err.data.error.includes('between 10 and 100')); }
    if(!blocked) throw new Error('server should reject assignedPercentage=5');
  });

  // ---------- 14. Color-coded status logic ----------
  await tryAsync('activityStatus: green/orange/red thresholds', async () => {
    if(w.activityStatus(70, 70) !== 'green') throw new Error('actual==assigned should be green');
    if(w.activityStatus(95, 70) !== 'green') throw new Error('actual>assigned should be green');
    if(w.activityStatus(60, 70) !== 'orange') throw new Error('60 vs 70 should be orange (within 15)');
    if(w.activityStatus(40, 70) !== 'red') throw new Error('40 vs 70 should be red (more than 15 below)');
  });

  await tryAsync('tanvir set to 90% (assigned 80) shows green dot on Daily Reports', async () => {
    const tanvirId = w.getUserByUsername('tanvir').id;
    w.openSetPercentModal(tanvirId); await wait(50);
    w.document.getElementById('spPosts').value = '90';
    w.document.querySelector('input[name="spMode"][value="percent"]').checked = true;
    w.toggleEntryMode('sp','percent');
    w.document.getElementById('spPercent').value = '90';
    w.document.getElementById('spReason').value = 'test';
    submit(w, 'spPercent');
    await wait(400);
    w.goto('daily'); await wait(50);
    if(!html(w).includes('status-dot green')) throw new Error('expected a green status dot on the daily reports page');
  });

  // ---------- 15. Member directory ----------
  await tryAsync('All Community Members directory has its own sidebar page now', async () => {
    if(!w.document.querySelector('.nav-item[onclick*="\'directory\'"]')) throw new Error('expected an "All Members" nav item');
    w.goto('directory'); await wait(50);
    const dirHtml = html(w);
    if(!dirHtml.includes('All Community Members')) throw new Error('directory section missing');
    if(!dirHtml.includes('Tanvir Shah')) throw new Error('tanvir missing from directory');
    if(!dirHtml.includes('@tanvir')) throw new Error('username missing from directory entry');
  });

  await tryAsync('a member (lisa) can also see the full directory, not just her own moderator group', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lisa';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.goto('directory'); await wait(50);
    if(!html(w).includes('@tanvir')) throw new Error('lisa (a member under a different moderator) should still see tanvir in the directory');
  });

  // ---------- 16. Premium payouts (no cooldown) ----------
  await tryAsync('admin awards monthly Premium to tanvir; the form and the winner show @usernames, not names', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await waitFor(() => w.currentUser && w.currentUser() && w.currentUser().role === 'admin');
    w.goto('leaderboard'); await wait(50);
    if(!html(w).includes('Award Monthly Premium') || html(w).includes('Weekly Premium')) throw new Error('the Leaderboard button should say Award Monthly Premium');
    w.openAwardPremiumModal(); await wait(50);
    const modal = w.document.getElementById('modalRoot').innerHTML;
    if(!modal.includes('Award Monthly Premium') || !modal.includes('Month ')) throw new Error('the award form should be monthly');
    const tanvirId = w.getUserByUsername('tanvir').id;
    const optText = id => Array.from(w.document.getElementById('pyMember').options).find(o => o.value === id).textContent;
    if(!optText(tanvirId).startsWith('@tanvir') || !optText(w.getUserByUsername('lisa').id).startsWith('@lisanovak')) throw new Error('Premium should list @usernames: ' + optText(tanvirId));
    if(w.document.getElementById('pyMember').textContent.includes('Tanvir Shah')) throw new Error('Premium should not show real names');
    w.relabelPayoutMembers('bonus');
    if(!optText(tanvirId).startsWith('Tanvir Shah')) throw new Error('other payout types list names');
    w.relabelPayoutMembers('premium');
    w.document.getElementById('pyMember').value = tanvirId;
    w.document.getElementById('pyAmount').value = '25';
    w.document.getElementById('pyMonetized').checked = true;
    w.document.getElementById('pyNote').value = 'Month 1 winner';
    submit(w, 'pyMember');
    await wait(400);
    await w.fetchPayouts();
    if(!w.state.payouts.lastPremiumWinner || w.state.payouts.lastPremiumWinner.userId !== tanvirId) throw new Error('lastPremiumWinner not set correctly: ' + JSON.stringify(w.state.payouts.lastPremiumWinner));
    if(w.state.payouts.communityTotal < 25) throw new Error('communityTotal should include the $25 award');
    if(w.premiumWinnerName(w.state.payouts.lastPremiumWinner) !== '@tanvir') throw new Error('the last winner should show as @tanvir, got ' + w.premiumWinnerName(w.state.payouts.lastPremiumWinner));
  });

  await tryAsync('no Premium cooldown: the same member can win Premium again right away', async () => {
    const tanvirId = w.getUserByUsername('tanvir').id;
    const res = await w.apiSend('POST', '/payouts', { userId: tanvirId, amount: 5, monetized: false, type: 'premium', note: 'second win', date: w.dateStr(0) });
    if(!res.payout) throw new Error('a second Premium award to the same member should be accepted');
    await w.fetchPayouts();
    w.goto('leaderboard', { lbMode: 'monthly' }); await wait(50);
    if(/cooldown/i.test(html(w))) throw new Error('the leaderboard should not mention any Premium cooldown');
    w.openAwardPremiumModal(); await wait(50);
    if(/cooldown/i.test(w.document.getElementById('pyMember').innerHTML)) throw new Error('the Premium form should not mark anyone as on cooldown');
    w.closeModal();
  });

  await tryAsync('non-admin cannot award payouts', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'john';
    w.document.getElementById('loginPassword').value = 'mod123456';
    submit(w, 'loginUsername');
    await wait(400);
    let blocked = false;
    try{ await w.apiSend('POST', '/payouts', { userId: w.getUserByUsername('lisa').id, amount: 5, monetized:true, type:'premium', date: w.dateStr(0) }); }
    catch(err){ blocked = err.message.includes('403') || (err.data && err.data.error); }
    if(!blocked) throw new Error('moderator should not be able to award payouts');
  });

  // ---------- 17. Daily Reports is now community-wide visible, edits stay scoped ----------
  await tryAsync('moderator (john) sees ALL members on Daily Reports, not just his own', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'john';
    w.document.getElementById('loginPassword').value = 'mod123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.goto('daily'); await wait(50);
    const dailyHtml = html(w);
    if(!dailyHtml.includes('Lisa Novak')) throw new Error("john should see his own member lisa");
    if(!dailyHtml.includes('Hamza Iqbal')) throw new Error("john should ALSO see hamza (not his own member) on Daily Reports now");
    if(!dailyHtml.includes('Tanvir Shah')) throw new Error("john should ALSO see tanvir (admin's member) on Daily Reports");
  });

  await tryAsync('moderator (john) cannot set activity: no Add/Edit on Daily Reports, no Set Activity on Members, API blocked', async () => {
    w.goto('daily'); await wait(50);
    const dailyHtml = html(w);
    if(dailyHtml.includes('openAddDailyModal')) throw new Error('john should not get Add/Edit buttons on Daily Reports');
    if(!dailyHtml.includes('Total Posts') || !dailyHtml.includes("Member's Posts")) throw new Error('Daily Reports should show Total Posts and Member’s Posts columns');
    if(/<th>Source<\/th>/.test(dailyHtml)) throw new Error('Source column should be gone');
    w.goto('members'); await wait(50);
    if(html(w).includes('openSetPercentModal')) throw new Error('john should not get a Set Activity button on Members');
    let blocked = false;
    try{ await w.apiSend('POST', '/activity', { userId: w.getUserByUsername('lisa').id, date: w.dateStr(0), posts: 5 }); } catch(err){ blocked = true; }
    if(!blocked) throw new Error('server should refuse activity writes from a moderator');
  });

  await tryAsync('moderator (john) has no CSV import access: no Imports menu, both import APIs blocked', async () => {
    if(w.document.querySelector('.nav-item[onclick*="\'imports\'"]')) throw new Error('john should not have an Imports menu item');
    let dailyBlocked = false, membersBlocked = false;
    try{ await w.apiSend('POST', '/activity/import', { csvText: 'username,repost_percentage\nlisa,50', date: w.dateStr(0), confirm: false }); } catch(err){ dailyBlocked = true; }
    try{ await w.apiSend('POST', '/users/import', { csvText: 'username,display_name\nnewbie,Newbie', confirm: false }); } catch(err){ membersBlocked = true; }
    if(!dailyBlocked || !membersBlocked) throw new Error('server should refuse CSV imports from a moderator');
  });

  await tryAsync('member (lisa) can open Daily Reports (read-only) and see other members\u2019 data', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lisa';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    if(!w.document.querySelector('.nav-item[onclick*="\'daily\'"]')) throw new Error('lisa should have a Daily Reports nav item now');
    w.goto('daily'); await wait(50);
    const dailyHtml = html(w);
    if(!dailyHtml.includes('@tanvir')) throw new Error('lisa should see tanvir (a member outside her own moderator group) on Daily Reports');
    if(dailyHtml.includes('btn-outline btn-sm" onclick="openAddDailyModal')) throw new Error('lisa (a member) should never see an Edit/Add button on Daily Reports');
  });

  await tryAsync('server still blocks a member from calling the activity API directly, despite read visibility', async () => {
    let blocked = false;
    try{ await w.apiSend('POST', '/activity', { userId: w.getUserByUsername('lisa').id, date: w.dateStr(0), posts: 99 }); }
    catch(err){ blocked = !!(err.data && err.data.error); }
    if(!blocked) throw new Error('member should not be able to write activity via the API');
  });

  // ---------- 18. Monetized flag ----------
  await tryAsync('admin marks tanvir as monetized, green monetized dot shows on the directory', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.goto('members'); await wait(50);
    const tanvirId = w.getUserByUsername('tanvir').id;
    w.openMemberModal(tanvirId); await wait(50);
    w.document.getElementById('mMonetized').checked = true;
    submit(w, 'mDisplayName');
    await wait(400);
    if(!w.getUserByUsername('tanvir').monetized) throw new Error('tanvir.monetized should be true after saving');
    w.goto('directory'); await wait(50);
    if(!html(w).includes('monetized-dot')) throw new Error('expected a monetized-dot in the directory for tanvir');
  });

  await tryAsync('server persists monetized=false by default for a new member', async () => {
    const res = await w.apiSend('POST', '/users', { role:'member', username:'freshmember', password:'user123456', displayName:'Fresh Member', assignedPercentage:50 });
    if(res.user.monetized !== false) throw new Error('new member should default monetized:false, got ' + res.user.monetized);
  });

  // ---------- 19. Members can only open their OWN detail page (weekly report + payouts) ----------
  await tryAsync('a member cannot open another member\u2019s weekly report / payouts, but can open their own', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lisa';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    const tanvirId = w.getUserByUsername('tanvir').id;
    const lisaId = w.getUserByUsername('lisa').id;
    w.goto('memberDetail', {userId: tanvirId}); await wait(50);
    if(w.state.ui.view === 'memberDetail') throw new Error('goto should refuse to open tanvir\'s detail page for lisa');
    // even forcing the view directly shows a lock, not tanvir's data
    w.state.ui.view = 'memberDetail'; w.state.ui.params = { userId: tanvirId }; w.render(); await wait(50);
    if(!html(w).includes('only view your own')) throw new Error('expected a lock message on tanvir\'s detail page');
    if(html(w).includes('7-Day Breakdown')) throw new Error('tanvir\'s weekly breakdown should not render for lisa');
    w.goto('memberDetail', {userId: lisaId}); await wait(50);
    if(!html(w).includes('7-Day Breakdown')) throw new Error('lisa should still see her own detail page');
    w.goto('directory'); await wait(50);
    if(html(w).includes(`goto('memberDetail',{userId:'${tanvirId}'})`)) throw new Error('directory should not link lisa to tanvir\'s detail page');
  });

  await tryAsync('a member only receives their own payouts, and no amount for someone else\u2019s Premium win', async () => {
    const lisaId = w.getUserByUsername('lisa').id;
    await w.fetchPayouts();
    const py = w.state.payouts;
    if(py.scoped.some(p=>p.userId!==lisaId)) throw new Error('scoped payouts leaked another member\u2019s payout');
    if(py.lastPremiumWinner && py.lastPremiumWinner.userId!==lisaId && py.lastPremiumWinner.amount!==undefined) throw new Error('last Premium amount leaked to a member');
  });

  // ---------- 20. Weekly activity = % of days target was met (7/7 = 100%) ----------
  await tryAsync('weekly activity = average daily repost: 60,40,90,(missing),0,50,30 -> 38.6%, missing counts as 0%', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    // Weeks are counted from the community start date — pretend it started 6 days ago so this is a full 7-day week.
    await w.apiSend('PUT', '/settings', { startedOn: w.dateStr(-6) });
    const created = await w.apiSend('POST', '/users', { role:'member', username:'weeklytest', password:'user123456', displayName:'Weekly Test', assignedPercentage:50 });
    const id = created.user.id;
    const d = off => w.dateStr(off);
    await w.apiSend('POST', '/activity', { userId:id, date:d(-6), posts:null, manualPercentage:60, reason:'t' }); // achieved
    await w.apiSend('POST', '/activity', { userId:id, date:d(-5), posts:null, manualPercentage:40, reason:'t' }); // missed
    await w.apiSend('POST', '/activity', { userId:id, date:d(-4), posts:null, manualPercentage:90, reason:'t' }); // achieved
    // d(-3) intentionally left with no record at all — a missing day
    await w.apiSend('POST', '/activity', { userId:id, date:d(-2), posts:null, manualPercentage:0,  reason:'t' }); // 0% — missed
    await w.apiSend('POST', '/activity', { userId:id, date:d(-1), posts:null, manualPercentage:50, reason:'t' }); // exactly on target — achieved
    await w.apiSend('POST', '/activity', { userId:id, date:d(0),  posts:null, manualPercentage:30, reason:'t' }); // missed
    await w.fetchState();
    const ws = w.weeklyStats(id);
    if(ws.achievedDays !== 3) throw new Error('expected achievedDays=3, got ' + ws.achievedDays);
    if(Math.abs(ws.weeklyPct - 38.6) > 0.1) throw new Error('expected weeklyPct about 38.6 (270/7), got ' + ws.weeklyPct);
  });

  await tryAsync('weekly activity: 75% every day for 7 days = 75%', async () => {
    const created = await w.apiSend('POST', '/users', { role:'member', username:'perfectweek', password:'user123456', displayName:'Perfect Week', assignedPercentage:60 });
    const id = created.user.id;
    for(let off=-6; off<=0; off++){
      await w.apiSend('POST', '/activity', { userId:id, date: w.dateStr(off), posts:null, manualPercentage:75, reason:'t' });
    }
    await w.fetchState();
    const ws = w.weeklyStats(id);
    if(ws.achievedDays !== 7) throw new Error('expected achievedDays=7, got ' + ws.achievedDays);
    if(ws.weeklyPct !== 75) throw new Error('expected weeklyPct=75, got ' + ws.weeklyPct);
  });

  await tryAsync('a member added today has a 1-day week (no "Missing" days before they joined)', async () => {
    const created = await w.apiSend('POST', '/users', { role:'member', username:'joinedtoday', password:'user123456', displayName:'Joined Today', assignedPercentage:50 });
    const id = created.user.id;
    await w.apiSend('POST', '/activity', { userId:id, date: w.dateStr(0), posts:null, manualPercentage:60, reason:'t' });
    await w.fetchState();
    const ws = w.weeklyStats(id);
    if(ws.breakdown.length !== 1 || ws.totalDays !== 1) throw new Error('expected a 1-day week, got ' + ws.breakdown.length);
    if(ws.weeklyPct !== 60) throw new Error('60% on their only day should be a 60% week, got ' + ws.weeklyPct);
    w.state.ui.params = { dailyDate: w.dateStr(-2) }; w.state.ui.view = 'daily'; w.render(); await wait(50);
    if(html(w).includes('Joined Today')) throw new Error('Daily Reports for a date before they joined should not list them as Not reported');
  });

  await tryAsync('weekly activity for 36% and 59.5% (target 60%) is 47.8%, not 0%', async () => {
    const created = await w.apiSend('POST', '/users', { role:'member', username:'lexcase', password:'user123456', displayName:'Lex Case', assignedPercentage:60 });
    await w.apiSend('POST', '/activity', { userId:created.user.id, date:w.dateStr(-1), posts:null, manualPercentage:36, reason:'t' });
    await w.apiSend('POST', '/activity', { userId:created.user.id, date:w.dateStr(0), posts:null, manualPercentage:59.5, reason:'t' });
    await w.fetchState();
    const ws = w.weeklyStats(created.user.id);
    if(ws.weeklyPct !== 47.8) throw new Error('expected 47.8, got ' + ws.weeklyPct);
  });

  // ---------- 21. All Members / My Members toggle ----------
  await tryAsync('moderator Members page defaults to "My Members", toggling to "All" shows everyone with edit still scope-limited', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'john';
    w.document.getElementById('loginPassword').value = 'mod123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.goto('members'); await wait(50);
    let membersHtml = html(w);
    if(membersHtml.includes('Weekly Test')) throw new Error('default "My Members" view should not show tanvir\'s/admin\'s members like Weekly Test');
    if(!membersHtml.includes('Lisa Novak')) throw new Error('default view should still show johns own member lisa');

    w.state.ui.params.memberViewScope = 'all';
    w.render();
    await wait(50);
    membersHtml = html(w);
    if(!membersHtml.includes('Weekly Test')) throw new Error('"All Members" view should include members outside johns scope');
    // Edit button should still only render for johns own members even in All view
    const lisaRowEditable = membersHtml.includes(`openMemberModal('${w.getUserByUsername('lisa').id}')`);
    const weeklytestId = w.getUserByUsername('weeklytest').id;
    const weeklytestRowEditable = membersHtml.includes(`openMemberModal('${weeklytestId}')`);
    if(!lisaRowEditable) throw new Error('john should still have an Edit button for lisa in All view');
    if(weeklytestRowEditable) throw new Error('john should NOT have an Edit button for weeklytest (out of scope) even in All view');
  });

  await tryAsync('moderator Weekly Reports page also has an All/My toggle', async () => {
    w.goto('weekly'); await wait(50);
    if(!html(w).includes('My Members') || !html(w).includes('All Members')) throw new Error('expected an All/My toggle on the moderator Weekly Reports page');
  });

  // ---------- 22. General Add/Edit/Delete Payout (not tied to weekly Premium) ----------
  await tryAsync('admin adds a non-premium "bonus" payout to lisa with no cooldown restriction', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.goto('payouts'); await wait(50);
    if(!html(w).includes('All Payouts')) throw new Error('expected the dedicated Payouts page to render');
    w.openPayoutModal(); await wait(50);
    const lisaId = w.getUserByUsername('lisa').id;
    w.document.getElementById('pyType').value = 'bonus';
    w.document.getElementById('pyMember').value = lisaId;
    w.document.getElementById('pyAmount').value = '15';
    w.document.getElementById('pyMonetized').checked = true;
    w.document.getElementById('pyNote').value = 'Great week';
    submit(w, 'pyMember');
    await wait(400);
    await w.fetchPayouts();
    const lisaPayouts = w.state.payouts.scoped.filter(p=>p.userId===lisaId && p.type==='bonus');
    if(!lisaPayouts.length) throw new Error('expected a bonus payout for lisa');
    if(lisaPayouts[0].amount !== 15) throw new Error('bonus amount not saved correctly: ' + JSON.stringify(lisaPayouts[0]));
  });

  await tryAsync('a second bonus payout to the same member on the same day is NOT blocked', async () => {
    const lisaId = w.getUserByUsername('lisa').id;
    const res = await w.apiSend('POST', '/payouts', { userId: lisaId, amount: 5, monetized: true, type: 'bonus', note: 'another one', date: w.dateStr(0) });
    if(!res.payout) throw new Error('a second bonus payout should not be blocked by any cooldown');
  });

  await tryAsync('admin can edit an existing payout amount, community total updates accordingly', async () => {
    w.goto('payouts'); await wait(50);
    await w.fetchPayouts();
    const before = w.state.payouts.communityTotal;
    const lisaId = w.getUserByUsername('lisa').id;
    const target = w.state.payouts.scoped.find(p=>p.userId===lisaId && p.note==='Great week');
    if(!target) throw new Error('could not find the payout to edit');
    w.openPayoutModal({editingPayoutId: target.id}); await wait(50);
    w.document.getElementById('pyAmount').value = '50'; // was 15, +35
    submit(w, 'pyAmount');
    await wait(400);
    await w.fetchPayouts();
    const after = w.state.payouts.communityTotal;
    if(Math.abs((after - before) - 35) > 0.01) throw new Error(`expected community total to increase by 35, before=${before} after=${after}`);
    const edited = w.state.payouts.scoped.find(p=>p.id===target.id);
    if(edited.amount !== 50) throw new Error('edited amount not persisted: ' + JSON.stringify(edited));
  });

  await tryAsync('admin deletes a payout, community total decreases accordingly', async () => {
    const before = w.state.payouts.communityTotal;
    const lisaId = w.getUserByUsername('lisa').id;
    const target = w.state.payouts.scoped.find(p=>p.userId===lisaId && p.note==='another one');
    if(!target) throw new Error('could not find the payout to delete');
    await w.apiSend('DELETE', '/payouts/'+target.id);
    await w.fetchPayouts();
    const after = w.state.payouts.communityTotal;
    if(Math.abs((before - after) - 5) > 0.01) throw new Error(`expected community total to decrease by 5, before=${before} after=${after}`);
    if(w.state.payouts.scoped.find(p=>p.id===target.id)) throw new Error('deleted payout should no longer be in the list');
  });

  await tryAsync('non-admin cannot edit or delete payouts', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'john';
    w.document.getElementById('loginPassword').value = 'mod123456';
    submit(w, 'loginUsername');
    await wait(400);
    const anyPayout = w.state.payouts.myRecent[0] || (await (async()=>{ await w.fetchPayouts(); return w.state.payouts.scoped[0]; })());
    let editBlocked = false, deleteBlocked = false;
    if(anyPayout){
      try{ await w.apiSend('PUT', '/payouts/'+anyPayout.id, { amount: 999 }); } catch(err){ editBlocked = !!(err.data && err.data.error); }
      try{ await w.apiSend('DELETE', '/payouts/'+anyPayout.id); } catch(err){ deleteBlocked = !!(err.data && err.data.error); }
    }else{
      editBlocked = deleteBlocked = true; // nothing to test against, but don't fail the suite
    }
    if(!editBlocked || !deleteBlocked) throw new Error('moderator should not be able to edit/delete payouts');
  });

  // ---------- 23. Manual community funds ----------
  await tryAsync('non-admin cannot add community funds', async () => {
    let blocked = false;
    try{ await w.apiSend('POST', '/funds', { amount: 50 }); } catch(err){ blocked = true; }
    if(!blocked) throw new Error('moderator should not be able to add community funds');
  });

  await tryAsync('admin adds community funds via the real modal; total rises, no member gets it', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    if(!html(w).includes('openFundModal()')) throw new Error('expected an Add Funds button on the admin dashboard');
    const before = w.state.payouts.communityTotal;
    w.openFundModal(); await wait(50);
    w.document.getElementById('fundAmount').value = '120';
    w.document.getElementById('fundNote').value = 'Sponsor';
    submit(w, 'fundAmount');
    await wait(400);
    const after = w.state.payouts.communityTotal;
    if(Math.abs(after - before - 120) > 0.001) throw new Error(`community total should rise by 120 (was ${before}, now ${after})`);
    const entry = w.state.payouts.scoped.find(p=>p.type==='community' && p.note==='Sponsor');
    if(!entry || entry.userId) throw new Error('expected a community fund entry with no member');
    w.goto('payouts'); await wait(50);
    if(!html(w).includes('Community fund')) throw new Error('fund entry should be listed on the Payouts page');
  });

  await tryAsync('the /api/payouts endpoint refuses a member payout typed "community"', async () => {
    let blocked = false;
    try{ await w.apiSend('POST', '/payouts', { userId: w.getUserByUsername('lisa').id, amount: 5, type: 'community' }); } catch(err){ blocked = true; }
    if(!blocked) throw new Error('should have been rejected');
  });

  // ---------- 24. Leaderboard is community-wide, weekly = accumulated daily medals ----------
  await tryAsync('weekly medal table ranks by Gold, then Silver, then Bronze', async () => {
    const rows = w.weeklyLeaderboard(w.allMembers().filter(m=>m.status==='active').map(m=>m.id));
    for(let i=1;i<rows.length;i++){
      const a = rows[i-1], b = rows[i];
      const key = r => [r.goldDays, r.silverDays, r.bronzeDays];
      const [ag,as,ab] = key(a), [bg,bs,bb] = key(b);
      const ok = ag>bg || (ag===bg && (as>bs || (as===bs && ab>=bb)));
      if(!ok) throw new Error(`${a.user.displayName} ranked above ${b.user.displayName} with fewer medals`);
    }
    const totalGold = rows.reduce((s,r)=>s+r.goldDays,0);
    if(totalGold < 1) throw new Error('expected at least one gold day this week in the test data');
  });

  await tryAsync('a member sees the whole community on the leaderboard (daily + monthly), not just herself', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lisa';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.state.ui.params.lbMode = 'monthly'; w.goto('leaderboard'); await wait(50);
    if(!html(w).includes('@tanvir') || !html(w).includes('@perfectweek')) throw new Error('monthly leaderboard should list other members for lisa');
    if(!html(w).includes('medal-tally')) throw new Error('expected medal tallies on the monthly leaderboard');
    if(!html(w).includes('Monthly Medal Table')) throw new Error('leaderboard should show the monthly medal table');
    if(/\d%/.test(w.document.querySelector('.podium').textContent + w.document.querySelector('.lb-table').textContent)) throw new Error('the leaderboard should not show any percentages');
    w.state.ui.params.lbMode = 'daily'; w.render(); await wait(50);
    if(!html(w).includes('@perfectweek')) throw new Error('daily leaderboard should list other members for lisa');
    if(!html(w).includes('This Month')) throw new Error('daily leaderboard should also show the monthly medal tally');
    if(/\d%/.test(w.document.querySelector('.podium').textContent + w.document.querySelector('.lb-table').textContent)) throw new Error('the daily leaderboard should not show any percentages');
  });

  await tryAsync('a moderator sees the whole community on the leaderboard, not just his own members', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'john';
    w.document.getElementById('loginPassword').value = 'mod123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.state.ui.params.lbMode = 'monthly'; w.goto('leaderboard'); await wait(50);
    if(!html(w).includes('Perfect Week') || !html(w).includes('Tanvir Shah')) throw new Error('john should see members outside his group on the leaderboard');
  });

  await tryAsync('Members list is sorted A to Z; Daily Reports shows Member’s Posts then Total Posts as "x/y"', async () => {
    w.goto('members'); await wait(50);
    const names = Array.from(w.document.querySelectorAll('#membersTableWrap td[data-label="Member"] .cell-user > div:last-child > div:first-child')).map(e=>e.textContent.trim());
    const sorted = names.slice().sort((a,b)=>a.localeCompare(b, undefined, { sensitivity:'base' }));
    if(!names.length || names.join('|') !== sorted.join('|')) throw new Error('members not A-Z: ' + names.join(', '));
    w.goto('daily'); await wait(50);
    const h = html(w);
    if(h.indexOf("<th>Member's Posts</th>") > h.indexOf('<th>Total Posts</th>')) throw new Error("Member's Posts column should come before Total Posts");
    const lisaRec = w.getRecord(w.getUserByUsername('lisa').id, w.dateStr(0));
    if(lisaRec.qualityReposts !== 1) throw new Error('the CSV import should have stored lisa’s quality_reposts (1), got ' + lisaRec.qualityReposts);
    const expected = `1/${w.dailyCommunityTotal(w.dateStr(0))}`;
    if(!h.includes(`<td data-label="Total Posts">${expected}</td>`)) throw new Error('expected lisa’s Total Posts cell to read ' + expected);
    if(!h.includes(`<td data-label="Member's Posts"><b>${lisaRec.posts}</b></td>`)) throw new Error('Member’s Posts should show lisa’s own posts');
    if(h.indexOf("<th>Member's Posts</th>") < h.indexOf("<th>Today's Repost</th>")) throw new Error("Member's Posts should come after Today's Repost");
    if(!h.includes(`<td data-label="Total Posts">0/${w.dailyCommunityTotal(w.dateStr(0))}</td>`)) throw new Error('a member with no posts should read 0/total');
  });

  // ---------- 25. Weeks are fixed 7-day blocks from the community start date ----------
  await tryAsync('community started 9 days ago -> this is Week 2, covering only the last 3 days', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    await w.apiSend('PUT', '/settings', { startedOn: w.dateStr(-9) });
    await w.fetchState();
    const wk = w.currentWeek();
    if(wk.number !== 2) throw new Error('expected week 2, got ' + wk.number);
    if(wk.start !== w.dateStr(-2) || wk.dates.length !== 3) throw new Error(`expected week to start ${w.dateStr(-2)} with 3 days so far, got ${wk.start} / ${wk.dates.length}`);
    const perfect = w.weeklyStats(w.getUserByUsername('perfectweek').id);
    if(perfect.totalDays !== 3 || perfect.weeklyPct !== 75) throw new Error('perfectweek should average 75% over 3 days in week 2, got ' + perfect.weeklyPct + ' over ' + perfect.totalDays);
    const lb = w.weeklyLeaderboard(w.allMembers().filter(m=>m.status==='active').map(m=>m.id));
    const medalDays = lb.reduce((s,r)=>s+r.goldDays,0);
    if(medalDays > 3) throw new Error('only 3 days of gold medals can exist in a 3-day week, got ' + medalDays);
    let bad = false;
    try{ await w.apiSend('PUT', '/settings', { startedOn: 'not-a-date' }); } catch(e){ bad = true; }
    if(!bad) throw new Error('an invalid start date should be rejected');
  });

  // ---------- 26. "Today" = latest report day, rolling over at 1 AM community time ----------
  await tryAsync('report day stays on the 26th until 1 AM on the 28th (Asia/Karachi), then moves to the 27th', async () => {
    const realNow = w.Date.now;
    const at = iso => () => Date.parse(iso);
    try{
      w.state.settings.timezone = 'Asia/Karachi'; // UTC+5
      w.Date.now = at('2026-09-27T05:00:00Z'); // Sep 27, 10:00 AM PKT
      if(w.reportDay() !== '2026-09-26') throw new Error('Sep 27 daytime should show the 26th, got ' + w.reportDay());
      w.Date.now = at('2026-09-27T19:59:00Z'); // Sep 28, 12:59 AM PKT
      if(w.reportDay() !== '2026-09-26') throw new Error('just before 1 AM should still show the 26th, got ' + w.reportDay());
      w.Date.now = at('2026-09-27T20:00:00Z'); // Sep 28, 1:00 AM PKT
      if(w.reportDay() !== '2026-09-27') throw new Error('from 1 AM on the 28th it should show the 27th, got ' + w.reportDay());
      if(w.dateStr(0) !== '2026-09-27' || w.dateStr(-1) !== '2026-09-26') throw new Error('dateStr should be relative to the report day');
    }finally{
      w.Date.now = realNow;
    }
  });

  // ---------- 27. All Community Members: A to Z, WhatsApp for admin/mod only ----------
  await tryAsync('directory is A to Z; admin sees WhatsApp links, a member neither sees nor receives others’ numbers', async () => {
    const tanvirId = w.getUserByUsername('tanvir').id;
    await w.apiSend('PUT', '/users/'+tanvirId, { whatsapp: '923001112233' });
    await w.fetchState();
    w.goto('directory'); await wait(50);
    const names = Array.from(w.document.querySelectorAll('.directory-item > div:nth-child(2) > div:first-child')).map(e=>e.textContent.trim());
    const sorted = names.slice().sort((a,b)=>a.localeCompare(b, undefined, { sensitivity:'base' }));
    if(!names.length || names.join('|') !== sorted.join('|')) throw new Error('directory not A-Z: ' + names.join(', '));
    if(!html(w).includes('https://wa.me/923001112233')) throw new Error('admin should see tanvir’s WhatsApp link in the directory');

    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lisa';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    w.goto('directory'); await wait(50);
    if(html(w).includes('title="WhatsApp"')) throw new Error('a member should not see WhatsApp links in the directory');
    const leaked = w.state.users.filter(x => x.id !== w.state.session.currentUserId && x.whatsapp);
    if(leaked.length) throw new Error('a member received other people’s WhatsApp numbers: ' + leaked.map(x=>x.username).join(', '));
    if(w.state.directory.some(d => d.whatsapp !== undefined)) throw new Error('a member’s directory data should not include WhatsApp');
  });

  // ---------- 28. No Premium cooldown; low-activity warning ----------
  await tryAsync('Premium won in Week 1 can be won again in Week 2 (no cooldown)', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    const before = (await w.apiGet('/state')).settings.startedOn;
    await w.apiSend('PUT', '/settings', { startedOn: '2026-01-01' }); // Week 1 = Jan 1-7, Week 2 = Jan 8-14
    const id = w.getUserByUsername('perfectweek').id;
    try{
      await w.apiSend('POST', '/payouts', { userId:id, amount:10, monetized:true, type:'premium', date:'2026-01-03', note:'week 1 win' });
      const again = await w.apiSend('POST', '/payouts', { userId:id, amount:10, monetized:true, type:'premium', date:'2026-01-10', note:'week 2 win' });
      if(!again.payout) throw new Error('a Week 2 Premium award to the Week 1 winner should be allowed');
    }finally{
      await w.apiSend('PUT', '/settings', { startedOn: before });
      await w.fetchState();
    }
  });

  await tryAsync('weekly activity under half of the member’s own target (after 3+ days) -> removal warning, flagged for admins', async () => {
    if(w.warningThreshold(40) !== 20 || w.warningThreshold(80) !== 40 || w.warningThreshold(60) !== 30) throw new Error('the warning line should be half the assigned target');
    // Target 60% -> warned under 30%. 40, 20, 25 -> average 28.3% -> warned.
    const created = await w.apiSend('POST', '/users', { role:'member', username:'lowguy', password:'user123456', displayName:'Low Guy', assignedPercentage:60 });
    const id = created.user.id;
    for(const [off,pct] of [[-2,40],[-1,20],[0,25]]) await w.apiSend('POST', '/activity', { userId:id, date:w.dateStr(off), posts:null, manualPercentage:pct, reason:'t' });
    // Target 60% -> 55, 65, 50 -> average 56.7% -> NOT warned (even though two days are under their 60% target).
    const ok = await w.apiSend('POST', '/users', { role:'member', username:'goodavg', password:'user123456', displayName:'Good Average', assignedPercentage:60 });
    for(const [off,pct] of [[-2,55],[-1,65],[0,50]]) await w.apiSend('POST', '/activity', { userId:ok.user.id, date:w.dateStr(off), posts:null, manualPercentage:pct, reason:'t' });
    // Target 40% -> 45% every day is above their target, so NOT warned (the old flat 50% rule would have warned them).
    const lowTarget = await w.apiSend('POST', '/users', { role:'member', username:'lowtarget', password:'user123456', displayName:'Low Target', assignedPercentage:40 });
    for(const off of [-2,-1,0]) await w.apiSend('POST', '/activity', { userId:lowTarget.user.id, date:w.dateStr(off), posts:null, manualPercentage:45, reason:'t' });
    // Only 2 days counted so far, both missed -> 0% but too early to warn.
    const early = await w.apiSend('POST', '/users', { role:'member', username:'earlybird', password:'user123456', displayName:'Early Bird', assignedPercentage:50 });
    for(const [off,pct] of [[-1,10],[0,10]]) await w.apiSend('POST', '/activity', { userId:early.user.id, date:w.dateStr(off), posts:null, manualPercentage:pct, reason:'t' });
    await w.fetchState();
    const warn = w.lowActivityWarning(id);
    if(!warn || Math.abs(warn.weeklyPct - 28.3) > 0.1 || warn.threshold !== 30) throw new Error('expected Low Guy warned at 28.3% (line 30%), got ' + JSON.stringify(warn));
    if(w.lowActivityWarning(ok.user.id)) throw new Error('Good Average averages 56.7%, so should not be warned');
    if(w.lowActivityWarning(lowTarget.user.id)) throw new Error('Low Target averages 45% on a 40% target, so should not be warned');
    if(w.lowActivityWarning(early.user.id)) throw new Error('fewer than 3 days counted should not warn yet');
    w.goto('dashboard'); await wait(50);
    if(!html(w).includes('under half their target') || !html(w).includes('Low Guy') || !html(w).includes('(under 30%)')) throw new Error('admin dashboard should list Low Guy as at risk, under 30%');
    if(html(w).includes('Low Target ·')) throw new Error('admin dashboard should not list Low Target');
    w.goto('monthly'); await wait(50); // admins have Monthly Reports instead of Weekly; it still flags them
    if(!html(w).includes('under 30%</span>')) throw new Error('Monthly Reports should flag Low Guy under 30%');
    const pw = w.getUserByUsername('perfectweek').id;
    if(w.lowActivityWarning(pw)) throw new Error('perfectweek (75% every day) should not be warned');

    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lowguy';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    if(!html(w).includes('You will be removed if your weekly activity stays below 30% (half of your 60% target)')) throw new Error('member dashboard should show the removal warning with their own line');
    w.goto('weekly'); await wait(50);
    if(!html(w).includes('You will be removed')) throw new Error('My Weekly Activity should show the removal warning');
  });

  // ---------- 30. Past weeks stay viewable (this week + 4 back) ----------
  await tryAsync('last week is still viewable after it ends: leaderboard, weekly reports, member detail, my weekly', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    // Started 9 days ago -> Week 1 = days -9..-3 (finished), Week 2 = -2..today.
    await w.apiSend('PUT', '/settings', { startedOn: w.dateStr(-9) });
    await w.fetchState();
    const last = w.communityWeek(1);
    if(!last || last.number !== 1 || last.start !== w.dateStr(-9) || last.dates.length !== 7) throw new Error('expected a full 7-day Week 1, got ' + JSON.stringify(last));
    if(w.communityWeek(2) !== null) throw new Error('there is no week before Week 1');
    // perfectweek reported 75% on days -6..0, so 4 of those days fall in Week 1.
    const pw = w.getUserByUsername('perfectweek');
    const ws = w.weeklyStats(pw.id, last);
    if(ws.totalDays !== 4 || ws.weeklyPct !== 75) throw new Error('perfectweek should average 75% over 4 days in Week 1, got ' + ws.weeklyPct + ' over ' + ws.totalDays);
    const lb = w.weeklyLeaderboard(w.allMembers().filter(m=>m.status==='active').map(m=>m.id), last);
    if(lb.reduce((s,r)=>s+r.goldDays,0) > 7) throw new Error('a 7-day week cannot have more than 7 gold days');

    // Admins see Monthly Reports (with this month in its picker); a member page still opens a past week.
    w.goto('monthly'); await wait(50);
    if(!html(w).includes('Monthly Reports') || !html(w).includes('(this month)')) throw new Error('Monthly Reports should list this month');
    w.goto('memberDetail', { userId: pw.id, weekBack: 1 }); await wait(50);
    if(!html(w).includes('7-Day Breakdown — Week 1')) throw new Error('member detail should show the Week 1 breakdown');
    w.goto('weekly', { weekBack: 99 }); await wait(50);
    if(w.selectedWeek().back !== 0) throw new Error('a week before the community started should fall back to this week');

    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lowguy';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    // The community is only 9 days old, so there is no past month yet: picking one falls back to this month.
    w.goto('leaderboard', { lbMode: 'monthly', monthBack: 1 }); await wait(50);
    if(!html(w).includes('Monthly Medal Table — Month 1')) throw new Error('a member should see the monthly medal table');
    if(!html(w).includes('@perfectweek')) throw new Error('the monthly table should list the whole community');
    w.goto('weekly', { weekBack: 1 }); await wait(50);
    if(html(w).includes('You will be removed')) throw new Error('the removal warning is about this week only, not a past week');
  });

  // ---------- 31. Back from a member's page returns to where it was opened ----------
  await tryAsync('Back on a member page returns to the page it was opened from (Daily Reports keeps its date)', async () => {
    const me = w.getUserByUsername('lowguy').id;
    w.goto('daily', { dailyDate: w.dateStr(-1) }); await wait(50);
    w.goto('memberDetail', { userId: me }); await wait(50);
    w.goBack(); await wait(50);
    if(w.state.ui.view !== 'daily') throw new Error('Back should return to Daily Reports, got ' + w.state.ui.view);
    if(w.state.ui.params.dailyDate !== w.dateStr(-1)) throw new Error('Daily Reports should keep the date that was picked');
    w.goto('leaderboard', { lbMode: 'monthly' }); await wait(50);
    w.goto('memberDetail', { userId: me }); await wait(50);
    w.goBack(); await wait(50);
    if(w.state.ui.view !== 'leaderboard') throw new Error('Back should return to the Leaderboard, got ' + w.state.ui.view);
  });

  // ---------- 32. Daily Reports CSV download ----------
  await tryAsync('Daily Reports has a Download CSV button; the CSV has every member shown for that date', async () => {
    w.goto('daily', {}); await wait(50);
    if(!html(w).includes('Download CSV')) throw new Error('Daily Reports should have a Download CSV button');
    const rows = w.dailyReportCsvRows(w.dateStr(0));
    // Downloaded by a member, so people are named by X handle (Low Guy has none -> @lowguy) and there's no Username column.
    if(rows[0][0] !== 'Date' || rows[0][3] !== 'Member' || rows[0].includes('Username')) throw new Error('unexpected CSV header: ' + rows[0].join(','));
    const low = rows.find(r => r[3] === '@lowguy');
    if(!low || low[5] !== 25 || low[0] !== w.dateStr(0)) throw new Error('Low Guy should be in the CSV as @lowguy at 25%, got ' + JSON.stringify(low));
    if(rows.some(r => r.includes('Low Guy') || r.includes('Tanvir Shah'))) throw new Error('a member’s CSV should not contain real names');
    const shown = w.document.querySelectorAll('.daily-table tbody tr').length;
    if(rows.length - 1 !== shown) throw new Error(`CSV should have the same ${shown} rows as the page, got ${rows.length - 1}`);
  });

  // ---------- 33. Community months for the leaderboard ----------
  await tryAsync('leaderboard months run from the community start day (Sep 26 -> Sep 26-Oct 25, Oct 26-Nov 25)', async () => {
    const realNow = w.Date.now, realStart = w.state.settings.startedOn;
    try{
      w.state.settings.timezone = 'Asia/Karachi';
      w.state.settings.startedOn = '2026-09-26';
      w.Date.now = () => Date.parse('2026-11-04T07:00:00Z'); // Nov 4 noon PKT -> report day Nov 3
      const now = w.communityMonth(0), prev = w.communityMonth(1);
      if(now.number !== 2 || now.start !== '2026-10-26' || now.end !== '2026-11-25') throw new Error('this month should be Month 2, Oct 26-Nov 25, got ' + JSON.stringify(now));
      if(now.dates[now.dates.length-1] !== '2026-11-03') throw new Error('this month should run up to the report day');
      if(prev.number !== 1 || prev.start !== '2026-09-26' || prev.end !== '2026-10-25' || prev.dates.length !== 30) throw new Error('last month should be Month 1, Sep 26-Oct 25 (30 days), got ' + JSON.stringify(prev));
      if(w.communityMonth(2) !== null) throw new Error('there is no month before the community started');
      if(w.addMonthsIso('2026-01-31', 1) !== '2026-02-28') throw new Error('a 31st start should use the last day of a short month');
    }finally{
      w.Date.now = realNow; w.state.settings.startedOn = realStart;
    }
  });

  // ---------- 34. Members see X handles, not real names ----------
  await tryAsync('members see other members by X username (or @username without one); admins still see real names', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    const tanvir = w.getUserByUsername('tanvir');
    await w.apiSend('PUT', '/users/' + tanvir.id, { xUsername: 'tanvir_x' });
    await w.fetchState();
    w.goto('daily', {}); await wait(50);
    if(!html(w).includes('Tanvir Shah')) throw new Error('admins should still see real names on Daily Reports');

    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'lowguy';
    w.document.getElementById('loginPassword').value = 'user123456';
    submit(w, 'loginUsername');
    await wait(400);
    for(const [view, params] of [['daily', {}], ['leaderboard', { lbMode: 'monthly' }], ['leaderboard', { lbMode: 'daily' }], ['directory', {}]]){
      w.goto(view, params); await wait(50);
      const text = w.document.getElementById('root').querySelector('.content').textContent;
      if(text.includes('Tanvir Shah') || text.includes('Perfect Week')) throw new Error(`${view} (${params.lbMode||''}) shows real names to a member`);
      if(!text.includes('@tanvir_x')) throw new Error(`${view} (${params.lbMode||''}) should show Tanvir as @tanvir_x`);
      if(!text.includes('@perfectweek')) throw new Error(`${view} (${params.lbMode||''}) should fall back to @perfectweek for a member with no X handle`);
    }
  });

  // ---------- 35. Repost tracker CSV: video posts only, plus quotes + comments ----------
  await tryAsync('tracker CSV import keeps video posts only, and shows quotes + comments on Daily Reports and in the CSV', async () => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = 'admin';
    w.document.getElementById('loginPassword').value = 'admin123456';
    submit(w, 'loginUsername');
    await wait(400);
    const csv = 'username,total_posts,video_posts,picture_posts_not_counted,text_posts_not_counted,community_pool_total,pool_excluding_own_posts,'
      + 'total_reposts,quality_reposts,old_post_reposts,outside_community_reposts,picture_text_reposts_not_counted,'
      + 'quotes_made,quotes_of_group_posts,comments_on_others,comments_on_group_posts,repost_percentage,complete\n'
      + 'tanvir,9,4,3,2,40,36,12,8,1,3,2,3,2,7,5,22.2,yes';
    await w.apiSend('POST', '/activity/import', { csvText: csv, date: w.dateStr(0), confirm: true });
    await w.fetchState();
    const rec = w.getRecord(w.getUserByUsername('tanvir').id, w.dateStr(0));
    if(rec.posts !== 4) throw new Error('only video posts should count as the member’s posts (4), got ' + rec.posts);
    const want = { quotesMade:3, quotesGroup:2, commentsMade:7, commentsGroup:5, oldPostReposts:1, outsideReposts:3, picturePosts:3, textPosts:2 };
    for(const k of Object.keys(want)) if(rec[k] !== want[k]) throw new Error(`${k} should be ${want[k]}, got ${rec[k]}`);
    w.goto('daily', {}); await wait(50);
    const h = html(w);
    if(!h.includes('<th>Quotes</th><th>Comments</th>')) throw new Error('Daily Reports should have Quotes and Comments columns');
    if(!h.includes('<td data-label="Quotes"><b>3</b> <span class="muted">(2 group)</span></td>')) throw new Error('tanvir should show 3 quotes (2 group)');
    if(!h.includes('<td data-label="Comments"><b>7</b> <span class="muted">(5 group)</span></td>')) throw new Error('tanvir should show 7 comments (5 group)');
    const rows = w.dailyReportCsvRows(w.dateStr(0));
    const head = rows[0], row = rows.find(r => r[4] === 'tanvir');
    if(row[head.indexOf('Quotes Made')] !== 3 || row[head.indexOf('Comments on Group Posts')] !== 5) throw new Error('CSV should carry the quotes / comments numbers: ' + JSON.stringify(row));
    if(row[head.indexOf('Text Posts (not counted)')] !== 2) throw new Error('CSV should carry the text posts');
  });

  // ---------- 36. Ledger: admin only, its own password, the 20% / 15% / 5% split ----------
  const expectFail = async (fn, status, label) => {
    try{ await fn(); }catch(err){ if(!status || (err.message + JSON.stringify(err.data||{})).includes(status)) return err; throw new Error(`${label}: wrong error ${err.message}`); }
    throw new Error(`${label}: should have been refused`);
  };
  const loginAs = async (u, p) => {
    await w.logout(); await wait(300);
    w.document.getElementById('loginUsername').value = u;
    w.document.getElementById('loginPassword').value = p;
    submit(w, 'loginUsername');
    await wait(400);
  };

  await tryAsync('Ledger: a member and a moderator get no Ledger menu and the API refuses them', async () => {
    await loginAs('lisa', 'user123456');
    if(w.document.querySelector('.nav-item[onclick*="\'ledger\'"]')) throw new Error('a member should not see Ledger');
    await expectFail(() => w.apiGet('/ledger'), 'Admins only', 'member GET /ledger');
    await loginAs('john', 'mod123456');
    if(w.document.querySelector('.nav-item[onclick*="\'ledger\'"]')) throw new Error('a moderator should not see Ledger');
    await expectFail(() => w.apiSend('POST', '/ledger/password', { accountPassword: 'mod123456', newPassword: 'whatever1' }), 'Admins only', 'moderator set password');
  });

  await tryAsync('Ledger: admin sees it, it is locked, and creating the ledger password needs the admin login password', async () => {
    await loginAs('admin', 'admin123456');
    if(!w.document.querySelector('.nav-item[onclick*="\'ledger\'"]')) throw new Error('admin should have a Ledger menu item');
    await expectFail(() => w.apiGet('/ledger'), 'ledger_locked', 'GET /ledger before a password');
    const st = await w.apiGet('/ledger/status');
    if(st.hasPassword || st.unlocked) throw new Error('fresh ledger should have no password yet: ' + JSON.stringify(st));
    w.goto('ledger'); await wait(500);
    if(!html(w).includes('Create the ledger password')) throw new Error('expected the create-password screen');
    await expectFail(() => w.apiSend('POST', '/ledger/password', { accountPassword: 'wrongpass', newPassword: 'ledger-pass-1' }), 'admin login password to confirm', 'wrong admin password');
    await expectFail(() => w.apiSend('POST', '/ledger/password', { accountPassword: 'admin123456', newPassword: 'admin123456' }), 'different password', 'same as login');
    // through the real form
    w.document.getElementById('lgAcc').value = 'admin123456';
    w.document.getElementById('lgNew').value = 'ledger-pass-1';
    w.document.getElementById('lgNew2').value = 'ledger-pass-1';
    submit(w, 'lgAcc'); await waitFor(() => html(w).includes('Latest money movements'));
    if(!html(w).includes('Latest money movements')) throw new Error('ledger should open after creating the password: ' + html(w).slice(0, 200));
  });

  await tryAsync('Ledger: lock, wrong password refused, right one opens; the login password does NOT open it', async () => {
    await w.lgLock(); await wait(200);
    if(!html(w).includes('The Ledger is locked')) throw new Error('expected the locked screen');
    await expectFail(() => w.apiSend('POST', '/ledger/unlock', { password: 'admin123456' }), 'Wrong ledger password', 'login password');
    w.document.getElementById('lgPw').value = 'ledger-pass-1';
    submit(w, 'lgPw'); await waitFor(() => html(w).includes('Latest money movements'));
    if(!html(w).includes('Latest money movements')) throw new Error('the right ledger password should open it');
  });

  await tryAsync('Ledger: $115 payout, Rs 6,530 at 20% -> Rs 4,897.50 gateway + Rs 1,632.50 community; 15% and 5% too', async () => {
    const tanvir = w.getUserByUsername('tanvir').id, lisa = w.getUserByUsername('lisa').id, hamza = w.getUserByUsername('hamza').id;
    // Only monetized members get payouts: freshmember isn't, so it's refused and not listed.
    const fresh = w.getUserByUsername('freshmember').id;
    await expectFail(() => w.apiSend('POST', '/ledger/payouts', { memberId: fresh, usd: 10, date: w.dateStr(0) }), 'Only monetized', 'non-monetized payout');
    // Ticking "Monetized" on the website puts them in the Ledger the next time it's opened.
    await w.apiSend('PUT', '/users/' + lisa, { monetized: true });
    await w.apiSend('PUT', '/users/' + hamza, { monetized: true });
    w.goto('dashboard'); w.goto('ledger', { lgTab: 'members' }); await wait(800);
    if(html(w).includes('Fresh Member') || !html(w).includes('Lisa Novak') || !html(w).includes('Tanvir Shah')) throw new Error('Members tab should list only monetized members, freshly loaded');
    const { payout } = await w.apiSend('POST', '/ledger/payouts', { memberId: tanvir, usd: 115, date: w.dateStr(0) });
    if(payout.status !== 'pending') throw new Error('a new payout should be waiting');
    await expectFail(() => w.apiSend('POST', `/ledger/payouts/${payout.id}/receive`, { receivedPkr: 6530, rate: 10, receivedDate: w.dateStr(0) }), '20%, 15% or 5%', 'rate 10');
    await w.apiSend('POST', `/ledger/payouts/${payout.id}/receive`, { receivedPkr: 6530, rate: 20, receivedDate: w.dateStr(0) });
    const p2 = (await w.apiSend('POST', '/ledger/payouts', { memberId: lisa, usd: 80, date: w.dateStr(0) })).payout;
    await w.apiSend('POST', `/ledger/payouts/${p2.id}/receive`, { receivedPkr: 3410, rate: 15, receivedDate: w.dateStr(0) });
    const p3 = (await w.apiSend('POST', '/ledger/payouts', { memberId: hamza, usd: 60, date: w.dateStr(0) })).payout;
    await w.apiSend('POST', `/ledger/payouts/${p3.id}/receive`, { receivedPkr: 850, rate: 5, receivedDate: w.dateStr(0) });
    await w.apiSend('POST', '/ledger/moves', { type: 'send', pkr: 3000, from: 'gateway', to: 'account', date: w.dateStr(0) });
    await w.apiSend('POST', '/ledger/expenses', { pkr: 1200, pool: 'community', category: 'Tools & software', date: w.dateStr(0) });
    await expectFail(() => w.apiSend('POST', '/ledger/moves', { type: 'send', pkr: 5, from: 'gateway', to: 'gateway', date: w.dateStr(0) }), 'same pool', 'send to same pool');
    w.lg.data = await w.apiGet('/ledger');
    const b = w.lgBalances();
    if(b.gateway !== 4897.5 + 3410 - 3000 || b.account !== 3000 || b.community !== 1632.5 + 850 - 1200) throw new Error('balances wrong: ' + JSON.stringify(b));
    const su = w.lgSplitUsd(115, 20);
    if(su.gateway !== 17.25 || su.community !== 5.75) throw new Error('$ split wrong: ' + JSON.stringify(su));
    if(w.lg.data.members.find(m => m.id === tanvir).rate !== 20 || w.lg.data.members.find(m => m.id === lisa).rate !== 15) throw new Error('member rate should be remembered from the last payout');
    w.state.ui.params.lgTab = 'payouts'; w.render(); await wait(50);
    if(!html(w).includes('Rs 4,897.50') || !html(w).includes('$17.25')) throw new Error('Payouts tab should show the split in Rs and $');
    if(!html(w).includes('Payout of ') || !html(w).includes('+ New payout day')) throw new Error('Payouts tab should show one payout day at a time');
    if(!html(w).includes('@lisanovak')) throw new Error("payouts should show the member's X username");
    // Search by @X username: only that member's payouts, from every payout day.
    w.state.ui.params.lgQ = '@lisanov'; const found = w.lgPayoutsList(); w.state.ui.params.lgQ = '';
    if(!found.includes('Lisa Novak') || found.includes('Tanvir') || !found.includes('1 payout match')) throw new Error('payout search wrong: ' + found.slice(0, 200));
    const sum = w.lgReportHtml('summary', {});
    if(!sum.includes('Members who got a payout (3)')) throw new Error('summary should list the 3 members who got a payout');
    // The payout-day report: its members, the expense taken from Community Funds, and the pools after.
    const day = w.lgReportHtml('payday', { day: w.dateStr(0) });
    if(!day.includes('Payout report') || !day.includes('Tanvir') || !day.includes('Rs 1,200.00') || !day.includes('Money in each pool')) throw new Error('payout report incomplete');
    // Clear: the Payment Gateway money was sent to the payment gateway -> its balance is 0.
    await w.apiSend('POST', '/ledger/moves', { type: 'send', from: 'gateway', to: 'outside', recipient: w.eval('LG_CLEAR_TO'), pkr: w.lgBalances().gateway, date: w.dateStr(0) });
    w.lg.data = await w.apiGet('/ledger');
    if(w.lgBalances().gateway !== 0 || !w.lgEntries().some(e => e.kind === 'clear')) throw new Error('clear should empty the Payment Gateway');
  });

  await tryAsync('Admin reports: Monthly Reports replaces Weekly in the menu; "Monetized" shows only monetized members (Daily, Monthly, CSV)', async () => {
    const nav = w.navFor('admin').map(n => n.v);
    if(!nav.includes('monthly') || nav.includes('weekly')) throw new Error('admin menu should have Monthly Reports, not Weekly: ' + nav.join(','));
    if(!w.navFor('moderator').map(n => n.v).includes('weekly')) throw new Error('moderators keep Weekly Reports');
    await w.fetchState();
    // perfectweek reports every day and isn't monetized; lisa was ticked monetized above.
    const fresh = w.getUserByUsername('perfectweek'), lisa = w.getUserByUsername('lisa');
    if(fresh.monetized || !lisa.monetized) throw new Error('test setup: perfectweek not monetized, lisa monetized');
    w.setMonetizedOnly(false); w.goto('daily'); await wait(50);
    if(!html(w).includes(fresh.displayName)) throw new Error('"All members" should list perfectweek');
    w.setMonetizedOnly(true); await wait(50);
    if(html(w).includes(fresh.displayName) || !html(w).includes(lisa.displayName) || !html(w).includes('Monetized only')) throw new Error('"Monetized" should hide perfectweek and keep lisa');
    const csvNames = w.dailyReportCsvRows(w.dateStr(0)).slice(1).map(r => r[3]);
    if(csvNames.includes(fresh.displayName) || !csvNames.includes(lisa.displayName)) throw new Error('CSV should match the filter: ' + csvNames.join(','));
    w.goto('monthly'); await wait(50);
    if(!html(w).includes('Monthly Reports') || html(w).includes(fresh.displayName) || !html(w).includes(lisa.displayName)) throw new Error('Monthly Reports should keep the Monetized filter');
    w.setMonetizedOnly(false); await wait(50);
    if(!html(w).includes(fresh.displayName)) throw new Error('Monthly "All members" should list perfectweek');
    w.goto('memberDetail', { userId: lisa.id, period: 'month', monthBack: 0 }); await wait(50);
    if(!html(w).includes('Monthly Activity') || !html(w).includes('Daily Breakdown')) throw new Error('member page from Monthly Reports should show the month');
  });

  await tryAsync('Ledger: the password hash never reaches the browser (data or backup)', async () => {
    const d = await w.apiGet('/ledger'), bk = await w.apiGet('/ledger/backup');
    if(JSON.stringify(d).includes('passwordHash') || JSON.stringify(bk).includes('passwordHash') || JSON.stringify(d).includes('$2a$')) throw new Error('password hash leaked');
  });

  await tryAsync('Ledger: a sandbox backup restores, matching members by X username; unknown members are skipped', async () => {
    const sandbox = { members: [{ id: 'm_1', name: 'Tanvir', handle: 'tanvir_x', rate: 20 }, { id: 'm_2', name: 'Nobody Here', handle: 'nobody', rate: 5 }],
      payouts: [{ id: 'p_1', memberId: 'm_1', date: w.dateStr(0), usd: 50, status: 'received', rate: 20, receivedPkr: 2800, receivedDate: w.dateStr(0) },
                { id: 'p_2', memberId: 'm_2', date: w.dateStr(0), usd: 10, status: 'pending' }],
      expenses: [{ id: 'e_1', date: w.dateStr(0), pkr: 100, category: 'Other', pool: 'account', note: 'x' }], moves: [] };
    const { preview } = await w.apiSend('POST', '/ledger/restore', { backup: sandbox, confirm: false });
    if(preview.payouts !== 1 || !preview.skipped.includes('Nobody Here')) throw new Error('preview wrong: ' + JSON.stringify(preview));
    const before = await w.apiGet('/ledger');
    if(before.payouts.length < 3) throw new Error('preview must not change anything');
    await w.apiSend('POST', '/ledger/restore', { backup: sandbox, confirm: true });
    const after = await w.apiGet('/ledger');
    if(after.payouts.length !== 1 || after.payouts[0].memberId !== w.getUserByUsername('tanvir').id || after.expenses.length !== 1) throw new Error('restore wrong: ' + JSON.stringify(after.payouts));
  });

  await tryAsync('Ledger: "Clear all ledger data" needs the ledger password, empties payouts / expenses / board entries, keeps settings', async () => {
    await expectFail(() => w.apiSend('POST', '/ledger/clear', { password: 'admin123456' }), 'Wrong ledger password', 'clear with the login password');
    if((await w.apiGet('/ledger')).payouts.length !== 1) throw new Error('a wrong password must not clear anything');
    const r = await w.apiSend('POST', '/ledger/clear', { password: 'ledger-pass-1' });
    const after = await w.apiGet('/ledger');
    if(r.cleared.payouts !== 1 || r.cleared.expenses !== 1 || after.payouts.length || after.expenses.length || after.moves.length) throw new Error('clear wrong: ' + JSON.stringify(r));
    if(!(after.settings.usdRate > 0)) throw new Error('settings should stay');
  });

  await tryAsync('Ledger: logging out locks it again', async () => {
    await loginAs('admin', 'admin123456');
    await expectFail(() => w.apiGet('/ledger'), 'ledger_locked', 'GET /ledger after a new login');
    w.goto('ledger'); await wait(500);
    if(!html(w).includes('The Ledger is locked')) throw new Error('should ask for the ledger password again');
  });

  console.log(JSON.stringify(results, null, 2));
  const fails = results.filter(r => r[1].startsWith('FAIL'));
  console.log('\nTOTAL:', results.length, ' FAILS:', fails.length);
  process.exit(fails.length ? 1 : 0);
})();
