'use strict';
const TOKEN='foodie.rider.token';
const ESTIMATED_DELIVERY_EARNING = 30;
const $=s=>document.querySelector(s); const $$=s=>[...document.querySelectorAll(s)];
let rider=null, orders=[], available=[], reviews=[], areas=[], currentFilter='all', busy=false;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>'₹'+Number(v||0).toLocaleString('en-IN');
function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(toast.h);toast.h=setTimeout(()=>t.classList.remove('show'),2600)}
function logout(){localStorage.removeItem(TOKEN);location.href='login.html'}
async function api(method,path,body){const token=localStorage.getItem(TOKEN);const res=await fetch(path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body===undefined?undefined:JSON.stringify(body)});const data=await res.json().catch(()=>({}));if(res.status===401||res.status===403&&path==='/api/rider/me'){logout();throw new Error(data.error||'Please log in again')}if(!res.ok)throw new Error(data.error||'Request failed');return data}
const notificationPanel = setupPanelNotifications({
  role: "rider",
  api,
  isActive: () => $('#tab-notifications').classList.contains('show'),
  buttonClass: "primary-action"

});
const supportPanel = setupPanelSupport({
  role: 'rider',
  api,
  mount: '#supportMount',
  isActive: () => $('#tab-help').classList.contains('show')
});
async function supportBadge(){try{const {unread}=await api('GET','/api/rider/support');const b=$('#supportBadge');b.textContent=unread;b.hidden=!unread}catch(e){}}
supportBadge();setInterval(()=>{if(!document.hidden)supportBadge()},20000);window.addEventListener('foodie:support-created',supportBadge);
function openTab(name){$$('.tab-page').forEach(p=>p.classList.toggle('show',p.id==='tab-'+name));$$('.nav').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));if(name==='notifications')notificationPanel.load();if(name==='help')supportPanel.load();if(name==='reviews')refresh();history.replaceState(null,'','#'+name);window.scrollTo({top:0,behavior:'smooth'})}
$$('[data-tab]').forEach(b=>b.addEventListener('click',()=>openTab(b.dataset.tab)));
function setOnline(value){$('#onlineToggle').classList.toggle('on',value);$('#onlineToggle').setAttribute('aria-pressed',String(value));$('#onlineLabel').textContent=value?'You are online':'You are offline';$('#onlineBanner').classList.toggle('is-online',value);$('#bannerTitle').textContent=value?"You're online and ready!":"You're offline right now";$('#bannerText').textContent=value?'You are available to receive food delivery requests.':'Go online when you are ready to receive food delivery requests.';$('#onlineAction').textContent=value?'Go offline':'Go online'}
async function toggleOnline(){try{const next=$('#onlineToggle').getAttribute('aria-pressed')!=='true';const d=await api('PATCH','/api/rider/preferences',{is_online:next});setOnline(d.is_online);toast(d.is_online?'You are now online':'You are now offline')}catch(e){toast(e.message)}}
$('#onlineToggle').addEventListener('click',toggleOnline);$('#onlineAction').addEventListener('click',toggleOnline);
function dayKey(d){const x=new Date(d);return `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`}
function isToday(d){return dayKey(d)===dayKey(new Date())}
function orderCard(o,mode){const active=o.status!=='Delivered'&&o.status!=='Cancelled';let action='';if(mode==='available')action=`<button class="primary-action" data-pick="${o.id}">Accept pickup</button>`;else if(o.status==='Out for Delivery')action=`<label class="km-label">Distance (km) <input class="km" id="km-${o.id}" type="number" min="0.1" max="100" step="0.1" placeholder="e.g. 3.5"></label><button class="primary-action" data-done="${o.id}">Mark delivered</button>`;
const earnedAmount = mode !== 'completed' && o.status === 'Delivered' && o.pay != null
  ? `<strong class="order-amount">${money(o.pay)}<small>earned</small></strong>`
  : '';
const statusClass=o.status==='Delivered'?'delivered':o.status==='Out for Delivery'?'onway':'preparing';const itemText=(o.items||[]).join(', ');return `<article class="order-card" data-status="${active?'active':o.status==='Delivered'?'completed':'cancelled'}" data-search="${esc((o.code+' '+o.restaurant+' '+o.customer+' '+itemText).toLowerCase())}"><div class="order-top"><div><b class="order-id">${esc(o.code)}</b><span class="status ${statusClass}">${esc(o.status)}</span></div><div><strong class="order-amount">${money(ESTIMATED_DELIVERY_EARNING)}<small>${mode === 'completed' ? 'earned' : 'estimated earning'}</small></strong>${earnedAmount}</div></div><div class="order-route"><div class="route-row"><i class="pin pickup"></i><div><small>PICK UP FROM RESTAURANT</small><b>${esc(o.restaurant)}</b><p>${esc(o.pickup||o.city||'Address not provided')}</p></div></div><div class="route-row"><i class="pin drop"></i><div><small>DELIVER TO CUSTOMER</small><b>${esc(o.customer)}</b><p>${esc(o.address||'Address not provided')}</p></div></div></div><div class="order-meta"><span>🍱 ${esc(itemText||'Order items')}</span>${o.km?`<span>📏 ${o.km} km</span>`:''}<span>${o.created_at?new Date(o.created_at).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):''}</span></div>${action?`<div class="order-actions">${action}</div>`:''}</article>`}
function renderOrders(){const active=orders.filter(o=>!['Delivered','Cancelled'].includes(o.status));const completed=orders.filter(o=>o.status==='Delivered');const cancelled=orders.filter(o=>o.status==='Cancelled');$('#countAll').textContent=orders.length;$('#countActive').textContent=active.length;$('#countCompleted').textContent=completed.length;$('#countCancelled').textContent=cancelled.length;const list=currentFilter==='active'?active:currentFilter==='completed'?completed:currentFilter==='cancelled'?cancelled:orders;const q=$('#orderSearch').value.trim().toLowerCase();const filtered=list.filter(o=>!q||[o.code,o.restaurant,o.customer,(o.items||[]).join(' ')].join(' ').toLowerCase().includes(q));$('#orderList').innerHTML=filtered.length?filtered.map(o=>orderCard(o,'mine')).join(''):'<div class="panel empty">No deliveries match this filter yet.</div>';$('#activeList').innerHTML=active.length?active.map(o=>orderCard(o,'mine')).join(''):'<div class="panel empty">You have no active deliveries.</div>';$('#completedList').innerHTML=completed.length?completed.map(o=>orderCard(o,'completed')).join(''):'<div class="panel empty">Completed deliveries will appear here.</div>';}
$$('.filter[data-filter]').forEach(b=>b.addEventListener('click',()=>{$$('.filter[data-filter]').forEach(x=>x.classList.toggle('active',x===b));currentFilter=b.dataset.filter;renderOrders()}));$('#orderSearch').addEventListener('input',renderOrders);
function renderAvailable(){const ok=rider&&rider.status==='Approved'&&rider.is_online;$('#availableList').innerHTML=!ok?'<div class="panel empty">Go online to receive orders. Your account must be approved.</div>':available.length?available.map(o=>orderCard(o,'available')).join(''):'<div class="panel empty">No orders waiting right now. New orders will appear here automatically.</div>'}
function renderAreas(){const host=$('#areaTags');host.innerHTML=areas.map((a,i)=>`<span>${esc(a)} <button type="button" data-remove-area="${i}" aria-label="Remove ${esc(a)}">×</button></span>`).join('')||'<small>No delivery areas added yet.</small>';}
async function saveAreas(){try{const d=await api('PATCH','/api/rider/preferences',{areas});areas=d.areas;renderAreas();toast('Delivery areas saved')}catch(e){toast(e.message)}}
$('#addArea').addEventListener('click',()=>{const v=$('#areaInput').value.trim();if(!v)return toast('Enter a delivery area first');if(areas.some(a=>a.toLowerCase()===v.toLowerCase()))return toast('That area is already listed');areas.push(v);$('#areaInput').value='';saveAreas()});$('#areaTags').addEventListener('click',e=>{const b=e.target.closest('[data-remove-area]');if(!b)return;areas.splice(Number(b.dataset.removeArea),1);saveAreas()});
function renderReviews() {
  const entries = reviews.reviews || [];
  const count = reviews.count || 0;
  $('#ratingAverage').textContent = '⭐ ' + (reviews.average ?? '—');
  $('#statRating').innerHTML = count ? `${Number(reviews.average)} <small class="outof">/ 5</small>` : '—';
  const summary = `${count} delivery review${count === 1 ? '' : 's'}`;
  $('#ratingCaption').textContent = `Based on ${summary}`;
  $('#deliveryReviewSummary').textContent = count ? `★ ${reviews.average}/5 · ${summary}` : 'No delivery reviews yet.';
  const renderList = (rows) => rows.map((review) => `
    <article class="review">
      <div><b>${esc(review.customer)} · ${esc(review.order)}</b>
        <small>${esc(new Date(review.created_at).toLocaleString('en-IN'))}</small></div>
      <span>★ ${Number(review.rating)}/5</span>
      <p>${esc(review.comment || 'No written feedback.')}</p>
    </article>`).join('') || '<p class="sub-note">No customer delivery feedback yet.</p>';
  $('#reviewsList').innerHTML = renderList(entries.slice(0, 5));
  $('#deliveryReviewList').innerHTML = renderList(entries);
}
function fillProfile(){const fields={profileName:rider.name,profilePhone:rider.phone,profileEmail:rider.email,profileVehicle:rider.vehicle,profileVehicleNumber:rider.vehicle_number||'',profileCity:rider.city||'',profileLicence:rider.licence_number||'Not provided'};Object.entries(fields).forEach(([id,v])=>$('#'+id).value=v);$('#profileNameHeading').textContent=rider.name;$('#profileStatus').textContent=rider.status;$('#topName').textContent=rider.name+' · '+rider.vehicle;$('#welcomeName').textContent=rider.name}
$('#profileForm').addEventListener('submit',async e=>{e.preventDefault();const body={name:$('#profileName').value.trim(),phone:$('#profilePhone').value.trim(),vehicle:$('#profileVehicle').value.trim(),vehicle_number:$('#profileVehicleNumber').value.trim(),city:$('#profileCity').value.trim()};try{await api('PATCH','/api/rider/profile',body);await refresh();toast('Profile updated successfully')}catch(err){toast(err.message)}});
function renderStats() {
  const delivered = orders.filter(order => order.status === 'Delivered');
  const today = delivered.filter(order => isToday(order.delivered_at || order.created_at));
  const todayPay = today.reduce((sum, order) => sum + (order.pay || 0), 0);
  const active = orders.filter(
    order => !['Delivered', 'Cancelled'].includes(order.status)
  ).length;

  $('#statDeliveries').textContent = today.length;
  $('#statEarnings').textContent = money(todayPay);
  $('#statActive').textContent = active;
  $('#earnToday').textContent = money(todayPay);
  $('#earnTotal').textContent = money(rider.delivery_earnings ?? rider.earnings);
  $('#earnCount').textContent = rider.deliveries;
  $('#earnAverage').textContent = money(
    rider.deliveries ? Math.round((rider.delivery_earnings ?? rider.earnings) / rider.deliveries) : 0
  );

  $('#earnBonus').textContent = money(rider.bonus_earnings);
  const remaining = rider.orders_to_bonus;
  $('#earnNextBonus').textContent =
    `Next bonus: ${money(rider.next_bonus)} after ${remaining} more ${remaining === 1 ? 'delivery' : 'deliveries'}`;
  renderBonusPlan();
}

// 5 deliveries = ₹50, next 5 = +₹30 (₹80 in the cycle), next 5 = +₹30 (₹110 in the cycle), then it restarts.
function renderBonusPlan() {
  const steps = rider.bonus_steps || [50, 30, 30];
  const done = rider.cycle_progress || 0;
  const cycle = rider.cycle_orders || steps.length * 5;
  let running = 0;
  $('#bonusCycleLabel').textContent = `${done} / ${cycle} deliveries`;
  $('#bonusBarFill').style.width = `${Math.min(100, (done / cycle) * 100)}%`;
  $('#bonusSteps').innerHTML = steps.map((amount, i) => {
    running += amount;
    const reached = done >= (i + 1) * 5;
    return `<li class="${reached ? 'reached' : ''}"><b>${reached ? '✓' : (i + 1) * 5}</b>
      <div><strong>${i + 1 === 1 ? 'First' : 'Next'} 5 deliveries</strong><span>+${money(amount)} · ${money(running)} total this cycle</span></div></li>`;
  }).join('');
}

async function refresh() {
  if (busy) return;
  busy = true;
  let pickupsRendered = false;

  try {
    const [profile, myOrders, feedback, preferences] = await Promise.all([
      api('GET', '/api/rider/me'),
      api('GET', '/api/rider/orders'),
      api('GET', '/api/rider/reviews'),
      api('GET', '/api/rider/preferences')
    ]);

    rider = profile;
    orders = myOrders;
    reviews = feedback;
    areas = preferences.areas || [];
    rider.is_online = preferences.is_online;

    available = rider.status === 'Approved' && rider.is_online
      ? await api('GET', '/api/rider/available')
      : [];

    renderAvailable();
    pickupsRendered = true;

    fillProfile();
    setOnline(rider.is_online);
    renderAreas();
    renderReviews();
    renderOrders();
    renderStats();

    $('#todayDate').textContent = new Date().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch (error) {
    if (!pickupsRendered) {
      $('#availableList').textContent = `Could not load pickups: ${error.message}`;
    }
    toast(error.message);
  } finally {
    busy = false;
  }
}

document.addEventListener('click', async event => {
  const pickup = event.target.closest('[data-pick]');
  const delivered = event.target.closest('[data-done]');
  if (!pickup && !delivered) return;

  const button = pickup || delivered;
  button.disabled = true;

  try {
    if (pickup) {
      await api('POST', `/api/rider/orders/${pickup.dataset.pick}/pickup`, {});
      toast('Order accepted');
    } else {
      const orderId = delivered.dataset.done;
      const distance = $(`#km-${orderId}`)?.value;

      await api(
        'POST',
        `/api/rider/orders/${orderId}/deliver`,
        distance ? { km: Number(distance) } : {}
      );
      toast('Delivery completed');
    }
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
    await refresh();
  }
});

$('#logoutBtn').addEventListener('click', logout);

if (!localStorage.getItem(TOKEN)) {
  logout();
} else {
  const tab = location.hash.slice(1);
  if (tab) openTab(tab);
  refresh();

  setInterval(() => {
    const editing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
    if (!document.hidden && !editing) refresh();
  }, 12000);
}