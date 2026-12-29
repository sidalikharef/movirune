/* SPDX-License-Identifier: GPL-3.0-or-later */
#ifndef MOVIRUNE_PEER_CORE_H
#define MOVIRUNE_PEER_CORE_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
char *movirune_peer_start(const char *cache);
void movirune_peer_stop(void);
void movirune_peer_free(char *value);
uint64_t movirune_ios_begin(void);
void movirune_ios_cancel(uint64_t ticket);
char *movirune_ios_open(uint64_t ticket, const char *target, uint64_t *length);
char *movirune_ios_fetch(const char *target);
void movirune_ios_free(char *value);
#ifdef __cplusplus
}
#endif
#endif
