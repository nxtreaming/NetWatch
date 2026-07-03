(function () {
  'use strict';

  function getInitialData() {
    const el = document.getElementById('proxy-status-data');
    if (!el) return null;
    try {
      return JSON.parse(el.textContent || '{}');
    } catch (e) {
      console.error('Failed to parse initial data JSON:', e);
      return null;
    }
  }

  const data = getInitialData() || {};
  let currentSnapshotDate = data.currentSnapshotDate || '';
  let currentQueryDate = data.currentQueryDate || '';
  const csrfToken = data.csrfToken || '';
  let autoRefreshTimer = null;
  const TODAY = data.today || '';
  const INTERVAL_MS = Number(data.intervalMs || 300000);

  function buildFetchOptions() {
    const headers = {};
    if (csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
    return {
      headers,
      credentials: 'same-origin'
    };
  }

  function showRequestError(targetId, message) {
    const target = document.getElementById(targetId);
    if (!target) return;
    target.textContent = `⚠️ ${message}`;
    target.style.display = 'block';
  }

  async function parseApiResponse(response, stage) {
    const rawText = await response.text();
    if (rawText.trim() === '') {
      throw new Error(`${stage}失败：服务端返回空响应`);
    }

    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch (error) {
      throw new Error(`${stage}失败：服务端返回了非JSON响应`);
    }

    if (!response.ok || !payload || payload.success !== true) {
      const message = (payload && (payload.message || payload.error)) || `${stage}失败`;
      throw new Error(`${message}${response.status ? ` (HTTP ${response.status})` : ''}`);
    }

    return payload;
  }

  function toFixedSafe(value, digits) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return Number(0).toFixed(digits);
    }
    return parsed.toFixed(digits);
  }

  function startAutoRefresh() {
    if (autoRefreshTimer) {
      clearInterval(autoRefreshTimer);
    }
    autoRefreshTimer = setInterval(function () {
      location.reload();
    }, INTERVAL_MS);
  }

  async function updateTrafficChart(date) {
    try {
      const response = await fetch(`api.php?action=chart&date=${encodeURIComponent(date)}`, buildFetchOptions());
      const result = await parseApiResponse(response, '图表更新');
      createTrafficChart(result.data, date === TODAY, result.chart_context || {});
    } catch (error) {
      console.error('图表请求失败:', error);
      showRequestError('snapshot-info', error instanceof Error ? error.message : '图表请求失败，请稍后重试');
    }
  }

  function createTrafficChart(snapshots, isViewingToday, chartContext) {
    if (!snapshots || snapshots.length === 0) return;

    const labels = snapshots.map(s => s.snapshot_time.substring(0, 5));
    const rxData = [];
    const txData = [];
    const totalData = [];
    const initialIntervalMb = Number((chartContext && chartContext.initial_interval_mb) || 0);
    const maxIntervalMb = Number((chartContext && chartContext.max_interval_mb) || 51200);
    const normalizedInitialIntervalMb = initialIntervalMb > 0 && initialIntervalMb <= maxIntervalMb ? Number(initialIntervalMb.toFixed(2)) : 0;
    let lastValidSnapshot = null;

    for (let i = 0; i < snapshots.length; i++) {
      if (i === 0) {
        rxData.push(0);
        txData.push(0);
        totalData.push(normalizedInitialIntervalMb);
        lastValidSnapshot = snapshots[i];
      } else {
        let rxIncrement = (snapshots[i].rx_bytes - lastValidSnapshot.rx_bytes) / (1024 * 1024);
        let txIncrement = (snapshots[i].tx_bytes - lastValidSnapshot.tx_bytes) / (1024 * 1024);
        let totalIncrement = (snapshots[i].total_bytes - lastValidSnapshot.total_bytes) / (1024 * 1024);
        if (totalIncrement < 0) {
          rxIncrement = snapshots[i].rx_bytes / (1024 * 1024);
          txIncrement = snapshots[i].tx_bytes / (1024 * 1024);
          totalIncrement = snapshots[i].total_bytes / (1024 * 1024);
        }
        const accepted = totalIncrement >= 0 && totalIncrement <= maxIntervalMb;
        rxData.push(accepted ? Number(rxIncrement.toFixed(2)) : 0);
        txData.push(accepted ? Number(txIncrement.toFixed(2)) : 0);
        totalData.push(accepted ? Number(totalIncrement.toFixed(2)) : 0);
        if (accepted) {
          lastValidSnapshot = snapshots[i];
        }
      }
    }

    const ctx = document.getElementById('trafficChart');
    if (!ctx) return;
    if (window.trafficChartInstance) {
      window.trafficChartInstance.destroy();
    }

    const displayLabels = labels;
    const displayData = totalData;

    // 显示当前图上采样点增量总和（单位 GB）
    const chartIntervalSumEl = document.getElementById('chart-interval-sum');
    if (chartIntervalSumEl) {
      const totalIntervalMb = displayData.reduce((sum, value) => sum + (Number(value) || 0), 0);
      const totalIntervalGb = totalIntervalMb / 1024;
      chartIntervalSumEl.textContent = `当前采样点增量总和：${totalIntervalGb.toFixed(2)} GB`;
    }

    window.trafficChartInstance = new Chart(ctx, {
      type: 'line',
      data: {
        labels: displayLabels,
        datasets: [
          {
            label: '本时段流量',
            data: displayData,
            borderColor: 'rgb(75, 192, 192)',
            backgroundColor: 'rgba(75, 192, 192, 0.1)',
            borderWidth: 2,
            fill: true,
            tension: 0.4,
            pointRadius: 1,
            pointHoverRadius: 3
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            padding: 12,
            displayColors: false,
            titleFont: { size: 14, weight: 'bold' },
            bodyFont: { size: 13 },
            callbacks: {
              title: function (context) {
                const currentTime = context[0].label;
                const index = context[0].dataIndex;
                if (index === 0) return '上一采样点 → ' + currentTime;
                const prevTime = context[0].chart.data.labels[index - 1];
                return prevTime + ' → ' + currentTime;
              },
              label: function (context) {
                const value = parseFloat(context.parsed.y).toFixed(2);
                return '本时段流量: ' + value + ' MB';
              }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            title: { 
              display: false, 
              text: '每5分钟流量消耗', 
              font: { size: 14, weight: 'bold' },
              color: '#94a3b8'
            },
            ticks: { 
              stepSize: 1000, 
              callback: (v) => v + ' MB', 
              font: { size: 12 },
              color: '#94a3b8'
            },
            grid: { color: 'rgba(255, 255, 255, 0.08)' },
            border: { color: 'rgba(255, 255, 255, 0.1)' }
          },
          x: {
            title: { 
              display: false, 
              text: '时间', 
              font: { size: 14, weight: 'bold' },
              color: '#94a3b8'
            },
            ticks: { 
              font: { size: 11 }, 
              maxRotation: 45, 
              minRotation: 0, 
              autoSkip: true,
              color: '#94a3b8'
            },
            grid: { display: false },
            border: { color: 'rgba(255, 255, 255, 0.1)' }
          }
        }
      }
    });
  }

  // Expose functions globally (existing names)
  window.startAutoRefresh = startAutoRefresh;
  window.updateTrafficChart = updateTrafficChart;
  window.createTrafficChart = createTrafficChart;

  window.resetSnapshotToToday = function resetSnapshotToToday() {
    const dateInput = document.getElementById('snapshot-date');
    const today = TODAY;
    if (!dateInput) return;
    dateInput.value = today;
    currentSnapshotDate = today;
    updateTrafficChart(today);
    const backButton = document.getElementById('snapshot-back-today');
    if (backButton) backButton.style.display = 'none';
    const infoDiv = document.getElementById('snapshot-info');
    if (infoDiv) infoDiv.style.display = 'none';
    const tipText = document.getElementById('snapshot-tip');
    if (tipText) tipText.textContent = '💡 提示：显示当日连续采样增量（00:00点已包含昨日23:55~00:00）';
  };

  window.resetQueryToRecent = function resetQueryToRecent() {
    const dateInput = document.getElementById('query-date');
    const today = TODAY;
    if (!dateInput) return;
    dateInput.value = today;
    currentQueryDate = '';
    updateStatsTable('');
    const backButton = document.getElementById('query-back-recent');
    if (backButton) backButton.style.display = 'none';
    const queryForm = document.getElementById('query-date-form');
    if (queryForm) {
      const titleElement = queryForm.closest('.chart-section').querySelector('h2');
      if (titleElement) titleElement.textContent = '📊 最近32天流量统计';
    }
    const statsInfo = document.getElementById('stats-info');
    if (statsInfo) statsInfo.style.display = 'none';
  };

  window.handleSnapshotDateChange = function handleSnapshotDateChange() {
    const dateInput = document.getElementById('snapshot-date');
    const newDate = dateInput ? dateInput.value : '';
    if (newDate && newDate !== currentSnapshotDate) {
      currentSnapshotDate = newDate;
      updateTrafficChart(newDate);
      const isToday = newDate === TODAY;
      const backButton = document.getElementById('snapshot-back-today');
      if (backButton) backButton.style.display = isToday ? 'none' : 'inline-block';
      const infoDiv = document.getElementById('snapshot-info');
      if (infoDiv) {
        if (isToday) infoDiv.style.display = 'none';
        else {
          infoDiv.textContent = `📅 查询结果: 显示 ${newDate} 日流量数据`;
          infoDiv.style.display = 'block';
        }
      }
      const tipText = document.getElementById('snapshot-tip');
      if (tipText) tipText.textContent = '💡 提示：' + (isToday ? '显示当日连续采样增量（00:00点已包含昨日23:55~00:00）' : '显示当日全天流量数据');
    }
  };

  window.handleQueryDateChange = function handleQueryDateChange() {
    const dateInput = document.getElementById('query-date');
    const newDate = dateInput ? dateInput.value : '';
    if (newDate !== currentQueryDate) {
      currentQueryDate = newDate;
      updateStatsTable(newDate);
      const backButton = document.getElementById('query-back-recent');
      if (backButton) backButton.style.display = newDate ? 'inline-block' : 'none';
      const queryForm = document.getElementById('query-date-form');
      if (queryForm) {
        const statsSection = queryForm.closest('.chart-section');
        const titleElement = statsSection.querySelector('h2');
        if (titleElement) titleElement.textContent = newDate ? '📊 日期范围流量统计' : '📊 最近32天流量统计';
        const infoDiv = document.getElementById('stats-info');
        if (infoDiv) {
          if (newDate) {
            const startDate = new Date(newDate);
            startDate.setDate(startDate.getDate() - 7);
            const endDate = new Date(newDate);
            endDate.setDate(endDate.getDate() + 7);
            infoDiv.textContent = `📅 查询结果: 显示 ${newDate} 前后7天的流量数据（${startDate.toISOString().split('T')[0]} 至 ${endDate.toISOString().split('T')[0]}）`;
            infoDiv.style.display = 'block';
          } else {
            infoDiv.style.display = 'none';
          }
        }
      }
    }
  };

  async function updateStatsTable(centerDate) {
    try {
      const url = centerDate ? `api.php?action=stats&date=${encodeURIComponent(centerDate)}` : 'api.php?action=stats';
      const response = await fetch(url, buildFetchOptions());
      const result = await parseApiResponse(response, '统计数据更新');
      renderStatsTable(result.data, centerDate);
    } catch (error) {
      console.error('统计表格请求失败:', error);
      showRequestError('stats-info', error instanceof Error ? error.message : '统计数据请求失败，请稍后重试');
    }
  }

  function renderStatsTable(stats, centerDate) {
    const queryForm = document.getElementById('query-date-form');
    if (!queryForm) return;
    const statsSection = queryForm.closest('.chart-section');
    const tbody = statsSection ? statsSection.querySelector('tbody') : null;
    if (!tbody) return;

    tbody.replaceChildren();

    if (!stats || stats.length === 0) {
      const emptyRow = document.createElement('tr');
      const emptyCell = document.createElement('td');
      emptyCell.colSpan = 5;
      emptyCell.className = 'table-empty';
      emptyCell.textContent = '暂无数据';
      emptyRow.appendChild(emptyCell);
      tbody.appendChild(emptyRow);
      return;
    }

    // 获取今日日期，用于判断是否显示绿色点
    const today = TODAY || new Date().toISOString().split('T')[0];

    stats.forEach(stat => {
      const currentDate = stat.usage_date;

      // 直接使用后端返回的 daily_usage（已包含实时计算的今日数据）
      let calculatedDailyUsage = stat.daily_usage !== undefined ? stat.daily_usage : stat.used_bandwidth;

      const totalBandwidth = toFixedSafe(stat.total_bandwidth, 2);
      const usedBandwidth = toFixedSafe(stat.used_bandwidth, 2);
      const remainingBandwidth = toFixedSafe(stat.remaining_bandwidth, 2);
      const dailyUsage = toFixedSafe(calculatedDailyUsage, 2);

      const isHighlighted = !!centerDate && stat.usage_date === centerDate;
      const rowClass = isHighlighted ? 'row-highlight' : '';
      
      // 判断是否为今日数据，添加绿色点标识
      const isToday = currentDate === today;

      const row = document.createElement('tr');
      if (rowClass) {
        row.className = rowClass;
      }

      const dateCell = document.createElement('td');
      dateCell.textContent = String(stat.usage_date || '');
      if (isToday) {
        dateCell.appendChild(document.createTextNode(' '));
        const dot = document.createElement('span');
        dot.className = 'dot-green';
        dot.textContent = '●';
        dateCell.appendChild(dot);
      }

      const dailyCell = document.createElement('td');
      dailyCell.textContent = `${dailyUsage} GB`;

      const usedCell = document.createElement('td');
      usedCell.textContent = `${usedBandwidth} GB`;

      const totalCell = document.createElement('td');
      totalCell.textContent = `${totalBandwidth} GB`;

      const remainingCell = document.createElement('td');
      remainingCell.textContent = `${remainingBandwidth} GB`;

      row.appendChild(dateCell);
      row.appendChild(dailyCell);
      row.appendChild(usedCell);
      row.appendChild(totalCell);
      row.appendChild(remainingCell);
      tbody.appendChild(row);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    const snapshotDateForm = document.getElementById('snapshot-date-form');
    if (snapshotDateForm) {
      snapshotDateForm.addEventListener('submit', function (e) {
        e.preventDefault();
        window.handleSnapshotDateChange();
      });
    }

    const queryDateForm = document.getElementById('query-date-form');
    if (queryDateForm) {
      queryDateForm.addEventListener('submit', function (e) {
        e.preventDefault();
        window.handleQueryDateChange();
      });
    }

    startAutoRefresh();

    if (Array.isArray(data.todaySnapshots) && data.todaySnapshots.length > 0) {
      createTrafficChart(data.todaySnapshots, !!data.isViewingToday, data.chartDisplayContext || {});
    }
  });
})();
