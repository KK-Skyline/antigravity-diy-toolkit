// Check storage before importing the stage, while the original launch fragment is still available.
// 在选关模块载入前检查存储，保留尚未兑换的启动片段。
async function openStage(load) {
  if (!location.pathname.startsWith('/candidates/')) return load();
  try {
    const key = 'wallpaper-stage-probe-' + crypto.randomUUID();
    sessionStorage.setItem(key, '1');
    const readable = sessionStorage.getItem(key) === '1';
    sessionStorage.removeItem(key);
    if (!readable) throw new Error('Tab storage unavailable');
    await load();
  } catch (error) {
    console.warn('Stage unavailable, opening the library', error.name);
    location.replace('/library' + location.hash);
  }
}

openStage(() => import('./b-select.js'));
