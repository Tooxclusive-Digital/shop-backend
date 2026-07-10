export type User = {
    id: string;
    username: string;
    email: string;
    password: string;
    role: string;
    companyId: string;
    permissions: string[];
    firstName: string;
    lastName: string;
};
export type JwtType = {
    sub: string;
    email: string;
    iat: number;
    exp: number;
};
