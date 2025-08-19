// Cloud data layer for products and page content
// Pure JS (no <script> tags). Requires supabase client (supabase-init.js) and CDN lib in <head>.

const Store = (() => {
  const BUCKET = 'images';
  const PLACEHOLDER = 'placeholder.jpg';

  const toJson = (v) => (v == null ? null : Array.isArray(v) ? v : [v]);

  async function currentUser() {
    const { data: { user } } = await window.supabase.auth.getUser();
    return user || null;
  }

  async function login(email, password) {
    const { error } = await window.supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  async function logout() {
    await window.supabase.auth.signOut();
  }

  async function uploadImages(fileList) {
    const user = await currentUser();
    if (!user) throw new Error('Требуется вход');
    const files = Array.from(fileList || []);
    const urls = [];
    for (const f of files) {
      const path = `${user.id}/${Date.now()}-${(f.name || 'image').replace(/[^\w.\-]+/g,'_')}`;
      const { error } = await window.supabase.storage.from(BUCKET).upload(path, f, { upsert: false, contentType: f.type || 'application/octet-stream' });
      if (error) throw error;
      const { data } = window.supabase.storage.from(BUCKET).getPublicUrl(path);
      urls.push(data.publicUrl);
    }
    return urls;
  }

  async function saveProduct(p) {
    // normalize and prune to avoid schema mismatch; prevent spam inserts
    const allowed = new Set(['id','name','description','price','category','material','season','style','country','washing','composition','care','sizes','colors','images']);
    const base = {};
    for (const k in p) if (allowed.has(k)) base[k] = p[k];
    if (p.id != null && !isNaN(Number(p.id))) base.id = Number(p.id);
    base.images = toJson(base.images) || [PLACEHOLDER];
    base.sizes = toJson(base.sizes);
    base.colors = toJson(base.colors);

    // robust write with column-pruning on unknown-column errors
    async function writeOnce(payload, isUpdate) {
      if (isUpdate) {
        return window.supabase.from('products').update(payload).eq('id', payload.id).select().maybeSingle();
      } else {
        return window.supabase.from('products').insert(payload).select().single();
      }
    }

    async function safeWrite(payload, isUpdate, attempts = 0) {
      const { data, error } = await writeOnce(payload, isUpdate);
      if (!error) return data || payload;
      // Try to detect missing column and remove it
      const msg = String(error.message || error?.hint || '');
      const m = msg.match(/\'([^']+)\'\s+column/i);
      if (m && attempts < 10) {
        const col = m[1];
        const next = { ...payload };
        delete next[col];
        return safeWrite(next, isUpdate, attempts + 1);
      }
      throw error;
    }

    // Use UPSERT to avoid 406 when row doesn't exist yet
    async function upsertOnce(payload){
      return window.supabase.from('products').upsert(payload, { onConflict: 'id' }).select().single();
    }
    async function safeUpsert(payload, attempts=0){
      const { data, error } = await upsertOnce(payload);
      if (!error) return data || payload;
      const msg = String(error.message||error?.hint||'');
      const m = msg.match(/\'([^']+)\'\s+column/i);
      if (m && attempts < 10){
        const col = m[1];
        const next = { ...payload }; delete next[col];
        return safeUpsert(next, attempts+1);
      }
      // Do not remove id automatically to avoid дубликаты пачками
      throw error;
    }

    const result = await safeUpsert(base);
    return result?.id || base.id;
  }

  async function listProducts() {
    const { data, error } = await window.supabase.from('products').select('*').order('id');
    if (error) throw error;
    return data || [];
  }

  async function getProduct(id) {
    const { data, error } = await window.supabase.from('products').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  }

  function subscribeProducts(onChange) {
    const ch = window.supabase
      .channel('products-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, onChange)
      .subscribe();
    return () => window.supabase.removeChannel(ch);
  }

  // Page content (banners, transitions, about/main blocks)
  async function loadContent(key) {
    const { data, error } = await window.supabase.from('page_content').select('*').eq('key', key).single();
    if (error && error.code !== 'PGRST116') throw error;
    return data ? data.data : null;
  }

  async function saveContent(key, dataJson) {
    const { error } = await window.supabase.from('page_content')
      .upsert({ key, data: dataJson, updated_at: new Date().toISOString() });
    if (error) throw error;
  }

  function subscribeContent(onChange) {
    const ch = window.supabase
      .channel('content-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'page_content' }, onChange)
      .subscribe();
    return () => window.supabase.removeChannel(ch);
  }

  return { currentUser, login, logout, uploadImages, saveProduct, listProducts, getProduct, subscribeProducts, loadContent, saveContent, subscribeContent, PLACEHOLDER };
})();

window.Store = Store;


