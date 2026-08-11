alter table rule_packages
  drop constraint if exists rule_packages_player_count_check;

alter table rule_packages
  add constraint rule_packages_player_count_check
  check (player_count between 2 and 32);

comment on column rule_packages.player_count is
  'Number of participants. Werewolf engines currently support 6-18; generic strategy blueprints support 2-32.';
