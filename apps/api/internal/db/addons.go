package db

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"github.com/jackc/pgx/v5"
)

// AddonVault is an internal storage primitive, never exposed over sync or HTTP.
// Key delivery is deliberately external to the database. Call only after profile unlock.
type AddonVault struct {
	aead    cipher.AEAD
	version int32
}

func NewAddonVault(key []byte, version int32) (*AddonVault, error) {
	if len(key) != 32 || version <= 0 {
		return nil, errors.New("invalid vault key")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &AddonVault{gcm, version}, nil
}
func (v *AddonVault) Put(ctx context.Context, tx pgx.Tx, account, profile, addon string, value []byte) error {
	nonce := make([]byte, v.aead.NonceSize())
	rand.Read(nonce)
	sealed := v.aead.Seal(nil, nonce, value, []byte(account+"/"+profile+"/"+addon))
	tag, err := tx.Exec(ctx, `INSERT INTO profile_addons(profile_id,addon,key_version,nonce,ciphertext)
SELECT id,$3,$4,$5,$6 FROM profiles WHERE account_id=$1 AND id=$2
ON CONFLICT(profile_id,addon) DO UPDATE SET key_version=excluded.key_version,nonce=excluded.nonce,ciphertext=excluded.ciphertext`, account, profile, addon, v.version, nonce, sealed)
	if err == nil && tag.RowsAffected() != 1 {
		return pgx.ErrNoRows
	}
	return err
}
func (v *AddonVault) Get(ctx context.Context, tx pgx.Tx, account, profile, addon string) ([]byte, error) {
	var nonce, data []byte
	err := tx.QueryRow(ctx, `SELECT nonce,ciphertext FROM profile_addons a JOIN profiles p ON p.id=a.profile_id WHERE p.account_id=$1 AND p.id=$2 AND a.addon=$3 AND a.key_version=$4`, account, profile, addon, v.version).Scan(&nonce, &data)
	if err != nil {
		return nil, err
	}
	if len(nonce) != v.aead.NonceSize() {
		return nil, errors.New("invalid vault record")
	}
	return v.aead.Open(nil, nonce, data, []byte(account+"/"+profile+"/"+addon))
}
