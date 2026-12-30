-- Seed initial subjects, founder profile, site appearance & welcome announcement

INSERT OR IGNORE INTO subjects (id, slug, name, description, semester, sort_order) VALUES
(1, 'frsa', 'Financial Reporting, Statements and Analysis', 'Accounting fundamentals, corporate financial statements, ratio analysis, cash flow, cost accounting, budgeting & ABC.', 1, 1),
(2, 'obhr', 'Organisational Behaviour & HR Dynamics', 'Individual behaviour, personality, motivation, group dynamics, conflict, HRP, recruitment, training & industrial relations.', 1, 2),
(3, 'me', 'Managerial Economics', 'Demand & supply, forecasting, cost & production theory, market structures, oligopoly, game theory & Indian economy.', 1, 3),
(4, 'ibe', 'International Business Environment', 'Globalization, cultural & political environments, trade theories, WTO, IMF, internationalization & global competitiveness.', 1, 4),
(5, 'mm', 'Marketing Management', 'Marketing orientation, 7Ps mix, consumer behaviour, STP, product/pricing/distribution/promotion & modern trends.', 1, 5);

INSERT OR IGNORE INTO founder_profile (id, name, role_title, mission, bio, disclaimer) VALUES
(1, 'Raman Nishad', 'Founder, Raman MBA Student Help Portal',
'Helping LPU MBA students with study materials, practice questions, exam preparation and academic resources.',
'Welcome to Raman MBA Student Help Portal! As an LPU Online MBA student, I created this independent portal to make Semester 1 revision, MCQ practice, mock tests, and unit-wise notes accessible in one clean, mobile-friendly place.',
'This is an independent student-help platform and is not officially affiliated with or endorsed by Lovely Professional University (LPU).');

INSERT OR IGNORE INTO site_settings (key, value) VALUES
('site_title', 'Raman MBA Study Portal'),
('site_subtitle', 'LPU Online MBA · Semester 1 Learning Portal'),
('primary_color', '#6c3fc5'),
('secondary_color', '#1b1f4b'),
('bg_color', '#f4f2fb'),
('card_color', '#ffffff'),
('font_family', 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'),
('font_size_base', '16px'),
('button_radius', '8px'),
('card_radius', '12px'),
('default_theme', 'light'),
('dark_mode_enabled', 'true'),
('logo_key', ''),
('contact_email', 'support@ramanmbalpu.in');

INSERT OR IGNORE INTO announcements (id, title, content, is_important, is_published) VALUES
(1, 'Welcome to the Upgraded LPU MBA Student Learning Portal!',
'Now featuring Study Materials, Video Lectures, Blogs, Announcements, Founder Page, and full Mock Tests—all manageable from the Admin Panel.', 1, 1);
