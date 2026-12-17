import { request, freshSession, getSession } from './backend.js';
const link=document.getElementById('qa-preview-link');
let changed=false;
window.addEventListener('storage',event=>{if(event.key==='bored.session'){changed=true;link.hidden=true;}});
async function reveal(){
  try {
    const session=await freshSession(), id=session?.user?.id;
    if(changed||!id||!session.access_token)return;
    const rows=await request('/rest/v1/qa_preview_access?select=user_id&user_id=eq.'+encodeURIComponent(id),{token:session.access_token});
    if(changed||getSession()?.user?.id!==id||!Array.isArray(rows)||!rows.some(row=>row.user_id===id))return;
    const admin=await request('/rest/v1/analytics_admins?select=user_id&user_id=eq.'+encodeURIComponent(id),{token:session.access_token});
    if(!changed&&getSession()?.user?.id===id&&Array.isArray(admin)&&admin.some(row=>row.user_id===id))link.hidden=false;
  } catch { /* The preview must never block analytics. */ }
}
void reveal();
