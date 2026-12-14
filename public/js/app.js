(function () {
  var el = function (id) { return document.getElementById(id); };
  var BADGE = { ok: ['정상', 'ok'], up: ['연결됨', 'ok'], degraded: ['주의', 'warn'], down: ['연결 실패', 'bad'], not_configured: ['미설정', 'warn'] };

  function badge(key) {
    var b = BADGE[key] || [key, ''];
    return '<span class="badge ' + b[1] + '">' + b[0] + '</span>';
  }
  function row(label, valueHtml) {
    return '<div class="row"><span>' + label + '</span><span>' + valueHtml + '</span></div>';
  }
  function text(s) {
    var d = document.createElement('div');
    d.textContent = String(s);
    return d.innerHTML;
  }

  function load() {
    el('result').innerHTML = '<div class="row"><span>확인 중…</span></div>';
    fetch('/api/v1/health', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (json) {
        var d = json.data;
        el('result').innerHTML =
          row('서버', badge(d.status)) +
          row('데이터베이스', badge(d.database.status)) +
          row('버전', text(d.version)) +
          row('환경', text(d.environment)) +
          row('가동 시간', text(d.uptimeSeconds) + '초');
      })
      .catch(function () {
        el('result').innerHTML = row('서버', badge('down'));
      });
  }

  el('refresh').addEventListener('click', load);
  load();
})();
