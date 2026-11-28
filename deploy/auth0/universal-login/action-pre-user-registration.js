/**
 * Action do Auth0: Pre User Registration.
 *
 * Lê o campo "Name" acrescentado ao ecrã de registo (prompt partial, ver partials-signup.json)
 * e guarda-o em user_metadata.name. A Action pós-login usa este valor na claim https://garms/name.
 * O limite de 45 caracteres é o do campo `nome` nos contratos (ContaResolver).
 */
exports.onExecutePreUserRegistration = async (event, api) => {
  const nome = (event.request.body?.['ulp-name'] ?? '').trim();

  if (!nome) {
    api.validation.error('invalid_name', 'Please enter your name.');
    return;
  }

  if (nome.length > 45) {
    api.validation.error('invalid_name', 'Your name must have at most 45 characters.');
    return;
  }

  api.user.setUserMetadata('name', nome);
};
