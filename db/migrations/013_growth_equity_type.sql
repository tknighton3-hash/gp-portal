-- A third GP type: GE, growth equity (bootstrapped GPs such as Caravel, Tremont, Roan,
-- Farview, Expedition and Birchway). Safe to run more than once.
alter type gp_type add value if not exists 'GE';
