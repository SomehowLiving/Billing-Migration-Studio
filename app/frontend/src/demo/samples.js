// Copies of the three small files in app/examples, used to fill the demo on a first visit.

export const SAMPLES = {
  "generic_billing_sample.csv": `email,name,external_id,plan,status,amount,currency,billing_frequency
john@gmail.com,John Smith,cust_001,Pro,active,29,USD,monthly
jane@gmail.com,Jane Doe,cust_002,Starter,active,19,USD,monthly
sam@gmail.com,Sam Lee,cust_003,Enterprise,paused,499,USD,yearly
`,
  "chargebee_sample.csv": `customer_email,first_name,last_name,subscription_tier,billing_period,plan_amount,plan_currency,subscription_status
lara@chargebee-demo.com,Lara,Mendes,Growth,month,79,USD,active
marco@chargebee-demo.com,Marco,Singh,Scale,month,249,USD,active
nina@chargebee-demo.com,Nina,Park,Starter,year,19,EUR,active
`,
  "stripe_sample.csv": `email,name,plan,amount,currency,status
alice@acme.com,Alice Cooper,Pro,49,USD,active
bob@globex.com,Bob Stone,Starter,19,USD,active
carol@initech.com,Carol Diaz,Enterprise,499,USD,active
`,
};
