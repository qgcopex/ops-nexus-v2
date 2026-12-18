-- Menu names: Production -> Performance, Productivity dashboard -> Performance dashboard.
update tools set label = 'Performance' where key = 'production';
update tools set label = 'Performance dashboard' where key = 'dashboard';
