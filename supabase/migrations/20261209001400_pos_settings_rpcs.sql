begin;

create or replace function public._require_pos_manager(p_branch_id uuid)
returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if auth.uid() is null or not coalesce(
    public.jwt_role() = 'owner'
    or (public.jwt_role() = 'manager' and p_branch_id is not null and public.jwt_branch() = p_branch_id),
    false
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_branch_id is not null and not exists (
    select 1 from public.branches where id = p_branch_id and is_active
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

create or replace function public.save_register(
  p_register_id uuid, p_branch_id uuid, p_name text, p_is_active boolean, p_config jsonb
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public._require_pos_manager(p_branch_id);
  if p_branch_id is null or coalesce(length(btrim(p_name)), 0) not between 1 and 120
    or p_is_active is null or jsonb_typeof(p_config) is distinct from 'object'
    or coalesce(p_config ->> 'print_mode', '') not in ('escpos_serial','browser','none')
    or coalesce(p_config -> 'paper_width', 'null') not in ('58'::jsonb,'80'::jsonb)
    or jsonb_typeof(p_config -> 'auto_print') is distinct from 'boolean'
    or jsonb_typeof(p_config -> 'open_drawer_on_cash') is distinct from 'boolean' then
    raise exception 'invalid_register' using errcode = '22023';
  end if;
  if p_register_id is null then
    insert into public.registers(branch_id, name, is_active, config)
    values (p_branch_id, btrim(p_name), p_is_active, p_config) returning id into v_id;
  else
    update public.registers set name = btrim(p_name), is_active = p_is_active, config = p_config
    where id = p_register_id and branch_id = p_branch_id returning id into v_id;
    if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.delete_register(p_register_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid;
begin
  select branch_id into v_branch from public.registers where id = p_register_id;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform public._require_pos_manager(v_branch);
  delete from public.registers where id = p_register_id and branch_id = v_branch;
exception when foreign_key_violation then
  raise exception 'register_has_history';
end $$;

create or replace function public.save_pos_setting(p_branch_id uuid, p_key text, p_value jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_valid boolean := false;
  v_role text;
begin
  perform public._require_pos_manager(p_branch_id);
  case p_key
    when 'prices_include_vat' then v_valid := p_value = 'true'::jsonb;
    when 'vat_rate' then
      v_valid := jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::numeric between 0 and 100;
    when 'senior_pwd' then
      v_valid := jsonb_typeof(p_value -> 'enabled') = 'boolean'
        and jsonb_typeof(p_value -> 'vat_exempt') = 'boolean'
        and jsonb_typeof(p_value -> 'rate') = 'number'
        and (p_value ->> 'rate')::numeric between 0 and 100;
    when 'manual_discount_caps' then
      v_valid := true;
      foreach v_role in array array['cashier','pharmacist','manager','owner'] loop
        v_valid := v_valid and jsonb_typeof(p_value -> v_role) = 'number'
          and (p_value ->> v_role)::numeric between 0 and 100;
      end loop;
    when 'pin_lockout' then
      v_valid := jsonb_typeof(p_value -> 'attempts') = 'number'
        and jsonb_typeof(p_value -> 'minutes') = 'number'
        and (p_value ->> 'attempts') ~ '^[1-9][0-9]*$'
        and (p_value ->> 'minutes') ~ '^[1-9][0-9]*$'
        and (p_value ->> 'attempts')::numeric <= 2147483647
        and (p_value ->> 'minutes')::numeric <= 2147483647;
    when 'blind_cash_count', 'void_requires_open_shift' then
      v_valid := jsonb_typeof(p_value) = 'boolean';
    when 'receipt_header_lines' then
      if jsonb_typeof(p_value) = 'array' then
        v_valid := not exists (
          select 1 from jsonb_array_elements(p_value) as line(value) where jsonb_typeof(line.value) <> 'string'
        );
      end if;
    when 'receipt_footer', 'receipt_legal_text' then
      v_valid := jsonb_typeof(p_value) = 'string';
    when 'refund_window_days' then
      v_valid := jsonb_typeof(p_value) = 'number' and (p_value #>> '{}') ~ '^[0-9]+$'
        and (p_value #>> '{}')::numeric <= 2147483647;
    else v_valid := false;
  end case;
  if not coalesce(v_valid, false) then raise exception 'invalid_pos_setting' using errcode = '22023'; end if;

  -- Serialize the upsert across hosted schemas with different global uniqueness indexes.
  lock table public.settings in share row exclusive mode;
  update public.settings set value = p_value
  where branch_id is not distinct from p_branch_id and key = p_key;
  if not found then
    insert into public.settings(branch_id, key, value) values (p_branch_id, p_key, p_value);
  end if;
end $$;

create or replace function public.set_product_senior_pwd_eligible(p_product_id uuid, p_eligible boolean)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._require_pos_manager(public.jwt_branch());
  if p_eligible is null then raise exception 'invalid_pos_setting' using errcode = '22023'; end if;
  update public.products set senior_pwd_eligible = p_eligible where id = p_product_id and deleted_at is null;
  if not found then raise exception 'product_unavailable'; end if;
end $$;

revoke all on function public._require_pos_manager(uuid) from public, anon, authenticated;
revoke all on function public.save_register(uuid, uuid, text, boolean, jsonb),
  public.delete_register(uuid), public.save_pos_setting(uuid, text, jsonb),
  public.set_product_senior_pwd_eligible(uuid, boolean) from public, anon, authenticated;
grant execute on function public.save_register(uuid, uuid, text, boolean, jsonb),
  public.delete_register(uuid), public.save_pos_setting(uuid, text, jsonb),
  public.set_product_senior_pwd_eligible(uuid, boolean) to authenticated;

commit;
