-- Fill the company details printed on every document, only where they were never set.
update company_settings set legal_name = 'Jakkar Marketing Corporation' where legal_name in ('Jakkar ERP', '');
update company_settings set address = 'Oriole Street, Saint Michael Village (Gem Village), Ma''a, Davao City' where address is null or btrim(address) = '';
