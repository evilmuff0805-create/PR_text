// Native modal keeps keyboard focus inside the choice. Dismissal never
// counts as consent to omit dialogue.
export function confirmPendingExport(count, format, files = [], doc = document) {
  if (!count) return Promise.resolve(true);
  const title = '시간이 정해지지 않은 대사 ' + count + '개가 있습니다';
  const lines = files.map(file => file.number + '번 ' + file.label + ' · ' + file.count + '개 제외');
  const message = format.toLowerCase() === 'zip'
    ? '이 대사는 ZIP 안의 SRT에서 빠집니다. 표시할 대사가 없는 파일은 사용안내에만 기록됩니다.'
    : '지금 ' + format.toUpperCase() + '를 받으면 이 대사가 빠집니다. 원음을 듣고 시간을 지정하면 포함할 수 있습니다.';
  const dialog = doc.createElement('dialog');
  if (typeof dialog.showModal !== 'function') {
    return Promise.resolve(window.confirm([title, message, ...lines, '제외하고 다운로드할까요?'].join('\n')));
  }
  dialog.className = 'pending-export';
  dialog.setAttribute('aria-label', title);
  function add(tag, text, parent = dialog) {
    const el = doc.createElement(tag);
    el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  add('h2', title);
  add('p', message);
  if (lines.length) {
    const list = add('ul', '');
    for (const text of lines) add('li', text, list);
  }
  const actions = add('div', '');
  const back = add('button', '미확정 대사 확인하기', actions);
  back.className = 'button button--primary';
  const accept = add('button', '제외하고 다운로드', actions);
  accept.className = 'button button--secondary';
  return new Promise(resolve => {
    function finish(ok) {
      dialog.remove();
      resolve(ok);
    }
    dialog.addEventListener('close', () => finish(dialog.returnValue === 'download'), { once: true });
    back.onclick = () => dialog.close();
    accept.onclick = () => dialog.close('download');
    doc.body.appendChild(dialog);
    try { dialog.showModal(); back.focus(); } catch { finish(false); }
  });
}
