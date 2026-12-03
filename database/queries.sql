USE easytrip_db;

SELECT COUNT(*) AS email_used
FROM users
WHERE email = 'lara.haddad@example.com';

SELECT user_id, first_name, last_name, password_hash, role
FROM users
WHERE email = 'lara.haddad@example.com';

SELECT d.name, d.country, COUNT(a.acc_id) AS stays
FROM destinations d
LEFT JOIN accommodations a ON a.dest_id = d.dest_id
WHERE d.season = 'winter'
GROUP BY d.dest_id, d.name, d.country
ORDER BY stays DESC, d.name;

SELECT a.name, d.name AS place, d.country, a.price
FROM accommodations a
JOIN destinations d ON d.dest_id = a.dest_id
WHERE a.type = 'hotel' AND a.price <= 250
ORDER BY a.price;

SELECT a.name, a.category, d.name AS place, d.country, a.price
FROM accommodations a
JOIN destinations d ON d.dest_id = a.dest_id
WHERE a.type = 'chalet' AND a.setting = 'mountain' AND a.price <= 400
ORDER BY a.price;

SELECT a.name, a.type, d.name AS place, d.country, a.price
FROM accommodations a
JOIN destinations d ON d.dest_id = a.dest_id
WHERE a.name LIKE '%Lebanon%' OR d.name LIKE '%Lebanon%' OR d.country LIKE '%Lebanon%'
ORDER BY a.type, a.acc_id;

SELECT COUNT(*) AS overlapping_bookings
FROM bookings
WHERE acc_id = 28
  AND status <> 'cancelled'
  AND start_date < '2026-12-26'
  AND end_date > '2026-12-22';

START TRANSACTION;

INSERT INTO bookings (user_id, acc_id, start_date, end_date, travelers, total_price)
SELECT 2, a.acc_id, '2027-02-01', '2027-02-04', 2,
       DATEDIFF('2027-02-04', '2027-02-01') * a.price
FROM accommodations a
WHERE a.acc_id = 28;

SELECT booking_id, start_date, end_date, total_price, status
FROM bookings
WHERE booking_id = LAST_INSERT_ID();

ROLLBACK;

SELECT b.booking_id, a.name, a.type, d.name AS place, d.country,
       b.start_date, b.end_date, b.travelers, b.total_price, b.status
FROM bookings b
JOIN accommodations a ON a.acc_id = b.acc_id
JOIN destinations d ON d.dest_id = a.dest_id
WHERE b.user_id = 3
ORDER BY b.start_date;

SELECT ticket_id, type, CONCAT(origin, ' to ', destination) AS route,
       trip_type, depart_date, return_date, travelers, seat_class, status
FROM tickets
WHERE user_id = 3
ORDER BY depart_date;

SELECT b.booking_id, CONCAT(u.first_name, ' ', u.last_name) AS customer, u.email,
       a.name AS stay, b.start_date, b.end_date, b.total_price, b.created_at
FROM bookings b
JOIN users u ON u.user_id = b.user_id
JOIN accommodations a ON a.acc_id = b.acc_id
WHERE b.status = 'pending'
ORDER BY b.created_at;

START TRANSACTION;
UPDATE bookings SET status = 'confirmed' WHERE booking_id = 2;
SELECT booking_id, status FROM bookings WHERE booking_id = 2;
ROLLBACK;

SELECT i.inquiry_id, i.name, i.email, i.topic, i.created_at,
       IF(u.user_id IS NULL, 'visitor', 'customer') AS sender
FROM inquiries i
LEFT JOIN users u ON u.user_id = i.user_id
WHERE i.status = 'new'
ORDER BY i.created_at;

SELECT i.inquiry_id, i.name, i.topic, i.status, COUNT(r.reply_id) AS replies
FROM inquiries i
LEFT JOIN inquiry_replies r ON r.inquiry_id = i.inquiry_id
GROUP BY i.inquiry_id, i.name, i.topic, i.status
ORDER BY i.created_at DESC;

START TRANSACTION;
INSERT INTO inquiry_replies (inquiry_id, admin_id, message) VALUES (3, NULL, 'Yes, until 48 hours before you leave.');
UPDATE inquiries SET status = 'answered' WHERE inquiry_id = 3;
SELECT i.inquiry_id, i.status, r.message FROM inquiries i JOIN inquiry_replies r ON r.inquiry_id = i.inquiry_id WHERE i.inquiry_id = 3;
ROLLBACK;

SELECT i.inquiry_id, i.message, i.status, r.message AS reply, r.created_at AS replied_at
FROM inquiries i
LEFT JOIN inquiry_replies r ON r.inquiry_id = i.inquiry_id
WHERE i.user_id = 2
ORDER BY i.created_at DESC, r.created_at;

SELECT
  (SELECT COUNT(*) FROM users WHERE role = 'customer')  AS customers,
  (SELECT COUNT(*) FROM accommodations)                 AS accommodations,
  (SELECT COUNT(*) FROM bookings)                       AS bookings,
  (SELECT COUNT(*) FROM tickets)                        AS tickets,
  (SELECT COUNT(*) FROM inquiries WHERE status = 'new') AS new_inquiries;

SELECT DATE_FORMAT(created_at, '%Y-%m') AS month, COUNT(*) AS new_customers
FROM users
WHERE role = 'customer'
GROUP BY month
ORDER BY month;

SELECT status, COUNT(*) AS bookings, SUM(total_price) AS total_value
FROM bookings
GROUP BY status;

SELECT a.name, a.type, COUNT(*) AS bookings, SUM(b.total_price) AS total_value
FROM bookings b
JOIN accommodations a ON a.acc_id = b.acc_id
WHERE b.status <> 'cancelled'
GROUP BY a.acc_id, a.name, a.type
ORDER BY bookings DESC, total_value DESC
LIMIT 5;

SELECT type, COUNT(*) AS stays, ROUND(AVG(price), 2) AS average_price,
       MIN(price) AS lowest_price, MAX(price) AS highest_price
FROM accommodations
GROUP BY type;
