// SQL interview questions for the live room, with a small sample database every SQL run starts from.
// The reference answers are verified against this seed by scripts/check-live-sql.mjs.

export const SQL_SEED = `
CREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL, location TEXT);
CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, department_id INTEGER REFERENCES departments(id),
  manager_id INTEGER REFERENCES employees(id), salary INTEGER NOT NULL, hire_date TEXT NOT NULL);
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT, city TEXT, signup_date TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), order_date TEXT NOT NULL,
  amount REAL NOT NULL, status TEXT NOT NULL);
CREATE TABLE logins (user_id INTEGER NOT NULL, login_date TEXT NOT NULL);

INSERT INTO departments VALUES (1,'Engineering','Bengaluru'),(2,'Sales','Mumbai'),(3,'Finance','Pune'),(4,'HR','Delhi'),(5,'Legal','Chennai');
INSERT INTO employees VALUES
 (1,'Asha Rao','asha@corp.in',1,NULL,250000,'2015-04-01'),
 (2,'Vikram Singh','vikram@corp.in',1,1,180000,'2017-06-15'),
 (3,'Neha Gupta','neha@corp.in',1,2,190000,'2019-01-10'),
 (4,'Rahul Mehta','rahul@corp.in',1,2,120000,'2021-03-22'),
 (5,'Sara Khan','sara@corp.in',1,2,120000,'2022-07-01'),
 (6,'Imran Ali','imran@corp.in',2,1,150000,'2016-09-09'),
 (7,'Priya Nair','priya@corp.in',2,6,95000,'2020-11-30'),
 (8,'Karan Joshi','karan@corp.in',2,6,160000,'2018-02-14'),
 (9,'Divya Iyer','divya@corp.in',3,1,140000,'2017-12-01'),
 (10,'Arjun Das','arjun@corp.in',3,9,90000,'2023-05-05'),
 (11,'Meera Pillai','meera@corp.in',4,1,85000,'2019-08-19'),
 (12,'Rohit Verma','rohit@corp.in',4,11,70000,'2024-01-08');
INSERT INTO customers VALUES
 (1,'Ananya','ananya@mail.com','Mumbai','2023-01-05'),(2,'Bilal','bilal@mail.com','Delhi','2023-02-11'),
 (3,'Chitra','chitra@mail.com','Pune','2023-03-17'),(4,'Dev','dev@mail.com','Mumbai','2023-04-02'),
 (5,'Esha','esha@mail.com','Bengaluru','2023-05-20'),(6,'Farhan','farhan@mail.com','Delhi','2023-06-01'),
 (7,'Ananya','ananya.k@mail.com','Chennai','2023-07-09'),(8,'Gaurav','gaurav@mail.com','Pune','2023-08-15');
INSERT INTO orders VALUES
 (1,1,'2024-01-03',250.0,'DELIVERED'),(2,1,'2024-01-17',120.5,'DELIVERED'),(3,2,'2024-01-20',75.0,'CANCELLED'),
 (4,3,'2024-02-02',310.0,'DELIVERED'),(5,1,'2024-02-14',99.9,'SHIPPED'),(6,4,'2024-02-21',560.0,'DELIVERED'),
 (7,5,'2024-03-01',45.0,'DELIVERED'),(8,3,'2024-03-09',130.0,'SHIPPED'),(9,2,'2024-03-15',220.0,'DELIVERED'),
 (10,4,'2024-03-28',80.0,'CANCELLED'),(11,1,'2024-04-02',300.0,'DELIVERED'),(12,5,'2024-04-11',150.0,'DELIVERED');
INSERT INTO logins VALUES
 (1,'2024-05-01'),(1,'2024-05-02'),(1,'2024-05-03'),(1,'2024-05-05'),
 (2,'2024-05-01'),(2,'2024-05-03'),(2,'2024-05-04'),
 (3,'2024-05-10'),(3,'2024-05-11'),(3,'2024-05-12'),(3,'2024-05-13'),(3,'2024-05-13'),
 (4,'2024-05-20');
`;

export const SQL_SCHEMA_TEXT = `departments(id, name, location)
employees(id, name, email, department_id, manager_id, salary, hire_date)
customers(id, name, email, city, signup_date)
orders(id, customer_id, order_date, amount, status)
logins(user_id, login_date)`;

const q = (id, level, question, prompt, reference, followUps = []) => ({
  id, category: 'SQL', level, track: 'sql', question, prompt, language: 'sql', answer: reference, followUps,
});

export const SQL_QUESTIONS = [
  q('sql-01', 'Beginner', 'Find the second highest salary.',
    'Return one column second_highest_salary with the second highest distinct salary in employees. Think about ties and what to return if there is none.',
    `\`\`\`sql
-- 1. Subquery: the highest salary below the maximum
SELECT MAX(salary) AS second_highest_salary
FROM employees
WHERE salary < (SELECT MAX(salary) FROM employees);

-- 2. DISTINCT + LIMIT/OFFSET (returns no row instead of NULL when there is no second salary)
SELECT DISTINCT salary AS second_highest_salary
FROM employees ORDER BY salary DESC LIMIT 1 OFFSET 1;

-- 3. DENSE_RANK: generalises to the Nth highest
SELECT salary AS second_highest_salary FROM (
  SELECT salary, DENSE_RANK() OVER (ORDER BY salary DESC) AS rnk FROM employees
) WHERE rnk = 2 LIMIT 1;
\`\`\`
Expected: **190000**. Ties matter: DENSE_RANK and DISTINCT treat two equal salaries as one rank.`,
    [{ question: 'How do you get the Nth highest salary?', answer: 'Use DENSE_RANK() and filter rnk = N, or LIMIT 1 OFFSET N-1 on DISTINCT salaries.' }]),
  q('sql-02', 'Intermediate', 'Top 2 earners in every department.',
    'Return department, name and salary for the two highest-paid employees of each department (include ties). Order by department, then salary descending.',
    `\`\`\`sql
SELECT department, name, salary
FROM (
  SELECT d.name AS department, e.name, e.salary,
         DENSE_RANK() OVER (PARTITION BY e.department_id ORDER BY e.salary DESC) AS rnk
  FROM employees e JOIN departments d ON d.id = e.department_id
)
WHERE rnk <= 2
ORDER BY department, salary DESC;
\`\`\`
PARTITION BY restarts the ranking per department. DENSE_RANK keeps ties (Rahul and Sara are not both top 2 in Engineering, but equal salaries would share a rank); ROW_NUMBER would cut ties arbitrarily.`,
    [{ question: 'ROW_NUMBER vs RANK vs DENSE_RANK?', answer: 'ROW_NUMBER: 1,2,3,4 always unique. RANK: 1,2,2,4 leaves gaps after ties. DENSE_RANK: 1,2,2,3 no gaps.' }]),
  q('sql-03', 'Beginner', 'Employees who earn more than their manager.',
    'Return employee and manager names, and both salaries, for employees whose salary is higher than their manager\'s.',
    `\`\`\`sql
SELECT e.name AS employee, e.salary, m.name AS manager, m.salary AS manager_salary
FROM employees e
JOIN employees m ON m.id = e.manager_id
WHERE e.salary > m.salary;
\`\`\`
A **self join**: the same table twice with different aliases. Expected: Neha Gupta (190000) earns more than Vikram Singh (180000), and Karan Joshi (160000) more than Imran Ali (150000).`),
  q('sql-04', 'Intermediate', 'Departments whose average salary is above the company average.',
    'Return department name and its average salary (rounded) where the department average is higher than the average of all employees.',
    `\`\`\`sql
SELECT d.name AS department, ROUND(AVG(e.salary)) AS avg_salary
FROM employees e JOIN departments d ON d.id = e.department_id
GROUP BY d.id, d.name
HAVING AVG(e.salary) > (SELECT AVG(salary) FROM employees);
\`\`\`
WHERE filters rows before grouping; **HAVING** filters groups after aggregation. Expected: Engineering.`),
  q('sql-05', 'Beginner', 'Customers who never placed an order.',
    'Return the id and name of every customer with no orders at all.',
    `\`\`\`sql
-- LEFT JOIN anti-join
SELECT c.id, c.name
FROM customers c LEFT JOIN orders o ON o.customer_id = c.id
WHERE o.id IS NULL;

-- NOT EXISTS (usually the clearest and safe with NULLs)
SELECT c.id, c.name FROM customers c
WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id);
\`\`\`
Avoid \`NOT IN (SELECT customer_id …)\`: one NULL in the subquery makes it return no rows. Expected: Farhan, Ananya (id 7), Gaurav.`),
  q('sql-06', 'Beginner', 'Find duplicate customer names.',
    'Return each customer name that appears more than once, with how many times it appears.',
    `\`\`\`sql
SELECT name, COUNT(*) AS occurrences
FROM customers
GROUP BY name
HAVING COUNT(*) > 1;
\`\`\`
Expected: Ananya, 2. Follow-up: to delete duplicates keep MIN(id) per name:
\`DELETE FROM customers WHERE id NOT IN (SELECT MIN(id) FROM customers GROUP BY name);\``),
  q('sql-07', 'Intermediate', 'Running total of each customer\'s spend.',
    'For every delivered or shipped order, return customer_id, order_date, amount and the running total of that customer\'s spend up to and including the order.',
    `\`\`\`sql
SELECT customer_id, order_date, amount,
       SUM(amount) OVER (PARTITION BY customer_id ORDER BY order_date
                         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_total
FROM orders
WHERE status <> 'CANCELLED'
ORDER BY customer_id, order_date;
\`\`\`
A window function keeps every row (unlike GROUP BY). The explicit ROWS frame avoids surprises when two orders share a date.`),
  q('sql-08', 'Advanced', 'Users who logged in on 3 or more consecutive days.',
    'Return user_id and the length of their longest streak of consecutive login days, for users with a streak of at least 3. A user can log in more than once a day.',
    `\`\`\`sql
WITH days AS (
  SELECT DISTINCT user_id, login_date FROM logins
), grp AS (
  -- consecutive dates minus their row number give the same "island" key
  SELECT user_id, login_date,
         julianday(login_date) - ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY login_date) AS island
  FROM days
)
SELECT user_id, MAX(streak) AS longest_streak
FROM (SELECT user_id, island, COUNT(*) AS streak FROM grp GROUP BY user_id, island)
GROUP BY user_id
HAVING MAX(streak) >= 3;
\`\`\`
The classic **gaps and islands** pattern. DISTINCT first, otherwise a double login on one day breaks the arithmetic. Expected: user 1 → 3, user 3 → 4.`),
  q('sql-09', 'Intermediate', 'Month-over-month revenue growth.',
    'Using non-cancelled orders, return month (YYYY-MM), revenue, previous month revenue and growth percentage rounded to one decimal.',
    `\`\`\`sql
WITH monthly AS (
  SELECT strftime('%Y-%m', order_date) AS month, SUM(amount) AS revenue
  FROM orders WHERE status <> 'CANCELLED'
  GROUP BY 1
)
SELECT month, revenue,
       LAG(revenue) OVER (ORDER BY month) AS prev_revenue,
       ROUND(100.0 * (revenue - LAG(revenue) OVER (ORDER BY month)) / LAG(revenue) OVER (ORDER BY month), 1) AS growth_pct
FROM monthly
ORDER BY month;
\`\`\`
LAG reads the previous row in the window order. The first month has no previous value, so growth is NULL. In PostgreSQL use \`to_char(order_date, 'YYYY-MM')\` or \`date_trunc('month', …)\`.`),
  q('sql-10', 'Intermediate', 'Order count per status for each customer (pivot).',
    'Return one row per customer name with columns delivered, shipped and cancelled holding the number of orders in each status. Include customers with no orders as zeros.',
    `\`\`\`sql
SELECT c.name,
       SUM(CASE WHEN o.status = 'DELIVERED' THEN 1 ELSE 0 END) AS delivered,
       SUM(CASE WHEN o.status = 'SHIPPED'   THEN 1 ELSE 0 END) AS shipped,
       SUM(CASE WHEN o.status = 'CANCELLED' THEN 1 ELSE 0 END) AS cancelled
FROM customers c LEFT JOIN orders o ON o.customer_id = c.id
GROUP BY c.id, c.name
ORDER BY c.id;
\`\`\`
Conditional aggregation is the portable pivot. Grouping by id as well as name keeps the two customers called Ananya apart.`),
];
