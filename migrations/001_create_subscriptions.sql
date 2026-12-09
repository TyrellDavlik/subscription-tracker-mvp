CREATE TABLE public.subscriptions (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  amount numeric(10, 2) NOT NULL CHECK (amount BETWEEN 0.01 AND 99999999.99),
  frequency text NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'yearly')),
  next_payment_date date NOT NULL CHECK (next_payment_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31')
);
