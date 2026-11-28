alter table public.crm_clients
  add column feedback text not null default ''
  constraint crm_clients_feedback_length check (char_length(feedback) <= 4000);

notify pgrst, 'reload schema';
