export class PostgrestFilterBuilder {
  eq() {
    return this;
  }
}

export class PostgrestQueryBuilder {
  select = vi.fn();
  update = vi.fn(() => new PostgrestFilterBuilder());
}

export class PostgrestClient {

  // Add needed postgrestClient mocks
  // and other functions here.

  select = vi.fn();

  from = vi.fn();

  schema() {
    return this;
  }
}
