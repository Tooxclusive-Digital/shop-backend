import { CreateCompanyGoogleDto } from './create-company-google.dto';

// Apple-signup variant: the same fields as Google's. Identity (Apple ID,
// verified email, possibly a Hide My Email relay address) comes from the
// signup ticket.
export class CreateCompanyAppleDto extends CreateCompanyGoogleDto {}
