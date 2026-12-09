begin;

update public.branches
set timezone = 'Asia/Manila'
where btrim(timezone) = 'Tabalong, Dauis';

commit;
