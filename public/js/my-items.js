// My Items page: RAID items assigned to me across all visible projects.
(function () {
  if (!requireLogin()) return;
  document.getElementById('header-root').innerHTML = buildHeader('nav.myItems');
  document.getElementById('footer-root').innerHTML = buildFooter();
  I18N.load().then(() => { wireHeader(); wireFooter(); });

  const tbody = document.getElementById('my-items-tbody');

  async function loadMyItems() {
    try {
      const data = await API.get('/api/my-items');
      tbody.innerHTML = '';
      if (!data.items.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-state" data-i18n="myItems.empty"></td></tr>';
        I18N.apply();
        return;
      }
      for (const item of data.items) {
        const tr = document.createElement('tr');
        const isOverdue = item.is_overdue;
        tr.innerHTML = `
          <td><span class="pill type-${item.type}">${I18N.t('type.' + item.type)}</span></td>
          <td>
            <a href="/detail.html?id=${item.project_id}">${escapeHtml(item.title)}</a>
            <div class="muted">${escapeHtml(item.project_name)}</div>
          </td>
          <td><span class="pill status-${item.status}">${I18N.t('status.' + item.status)}</span></td>
          <td>${item.due_date ? escapeHtml(item.due_date) : ''} ${item.is_overdue ? '<span class="overdue-badge">' + I18N.t('myItems.overdue') + '</span>' : ''}</td>
        `;
        tbody.appendChild(tr);
      }
    } catch (err) {
      showToast(err.message, true);
    }
  }

  I18N.load().then(() => {
    I18N.apply();
    loadMyItems();
  });
})();
